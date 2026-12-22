import { Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import Redis from "ioredis";
import { AppConfig, CONFIG } from "../config";
import { REDIS } from "../redis/redis.module";
import { keyedHash, randomToken } from "../common/crypto";
import { Membership, USER_DIRECTORY, User, UserDirectory } from "../users/user-directory";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  organisation: { id: string; name: string; role: string };
}

export interface AccessClaims {
  sub: string;
  org: string;
  role: string;
  fam: string;
}

/**
 * Short-lived access JWTs plus opaque, rotating refresh tokens.
 *
 * Each login starts a token "family". Every refresh burns the old refresh
 * token and issues a new one in the same family. If a burned token is ever
 * presented again, someone copied it: the whole family is revoked and both
 * the thief and the user must sign in again.
 *
 *   rt:{hash}   { userId, orgId, family, uses }   (TTL = refresh lifetime)
 *   fam:{id}    present while the family is valid (TTL = refresh lifetime)
 *   sel:{hash}  userId, a one-shot ticket to pick an organisation (TTL 120 s)
 */
@Injectable()
export class TokenService {
  private readonly log = new Logger(TokenService.name);

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(USER_DIRECTORY) private readonly users: UserDirectory,
    private readonly jwt: JwtService,
  ) {}

  async issue(user: User, membership: Membership, family = randomToken(12)): Promise<TokenPair> {
    const claims: AccessClaims = { sub: user.id, org: membership.orgId, role: membership.role, fam: family };
    const accessToken = await this.jwt.signAsync(claims, { expiresIn: this.cfg.accessTtlSeconds });
    const refreshToken = randomToken(32);
    const ttl = this.cfg.refreshTtlSeconds;
    await this.redis
      .multi()
      .hset(`rt:${this.hash(refreshToken)}`, { userId: user.id, orgId: membership.orgId, family, uses: 0 })
      .expire(`rt:${this.hash(refreshToken)}`, ttl)
      .set(`fam:${family}`, user.id, "EX", ttl)
      .exec();
    return {
      accessToken,
      refreshToken,
      tokenType: "Bearer",
      expiresIn: this.cfg.accessTtlSeconds,
      organisation: { id: membership.orgId, name: membership.orgName, role: membership.role },
    };
  }

  async rotate(refreshToken: string): Promise<TokenPair> {
    const key = `rt:${this.hash(refreshToken)}`;
    // HINCRBY is atomic: of two concurrent refreshes with the same token, exactly one sees 1.
    const [[, uses], [, record]] = (await this.redis.multi().hincrby(key, "uses", 1).hgetall(key).exec()) as [[null, number], [null, Record<string, string>]];
    if (!record?.userId) {
      await this.redis.del(key);
      throw this.denied();
    }
    if (uses > 1) {
      await this.revokeFamily(record.family!);
      this.log.warn(`Refresh token reuse detected; family revoked for user ${record.userId}`);
      throw this.denied();
    }
    if (!(await this.redis.exists(`fam:${record.family}`))) throw this.denied();

    // Re-check access on every refresh: someone removed from an organisation loses it at the next refresh, not in 30 days.
    const user = await this.users.findById(record.userId);
    const membership = user?.memberships.find((m) => m.orgId === record.orgId && m.active);
    if (!user || !membership) {
      await this.revokeFamily(record.family!);
      throw this.denied();
    }
    return this.issue(user, membership, record.family);
  }

  async revokeFamily(family: string): Promise<void> {
    await this.redis.del(`fam:${family}`);
  }

  async isFamilyActive(family: string): Promise<boolean> {
    return (await this.redis.exists(`fam:${family}`)) === 1;
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    try {
      return await this.jwt.verifyAsync<AccessClaims>(token);
    } catch {
      throw this.denied();
    }
  }

  async createSelectionTicket(userId: string): Promise<string> {
    const ticket = randomToken(24);
    await this.redis.set(`sel:${this.hash(ticket)}`, userId, "EX", 120);
    return ticket;
  }

  async redeemSelectionTicket(ticket: string): Promise<string> {
    const userId = await this.redis.getdel(`sel:${this.hash(ticket)}`);
    if (!userId) throw new UnauthorizedException({ error: "invalid_ticket", message: "Sign in again." });
    return userId;
  }

  private hash(token: string) {
    return keyedHash(token, this.cfg.otpPepper);
  }

  private denied() {
    return new UnauthorizedException({ error: "invalid_token", message: "Sign in again." });
  }
}
