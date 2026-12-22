import { HttpException, HttpStatus, Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import Redis from "ioredis";
import { AppConfig, CONFIG } from "../config";
import { REDIS } from "../redis/redis.module";
import { generateCode, keyedHash, safeEqualHex } from "../common/crypto";
import { normaliseIdentifier } from "../common/identifier";
import { hitLimit } from "../common/rate-limit";
import { OTP_SENDER, OtpSender } from "../senders/otp-sender";
import { USER_DIRECTORY, User, UserDirectory } from "../users/user-directory";

/**
 * One-time codes, stored in Redis so every instance shares them and they
 * survive a restart. Only a keyed hash of the code is kept.
 *
 *   otp:{id}      hash of the current code      (TTL = code lifetime)
 *   otp:try:{id}  failed attempts                (TTL = code lifetime)
 *   otp:lock:{id} present while locked out       (TTL = lock time)
 */
@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(USER_DIRECTORY) private readonly users: UserDirectory,
    @Inject(OTP_SENDER) private readonly sender: OtpSender,
  ) {}

  /** Always resolves the same way whether or not the account exists, so the endpoint can't be used to discover users. */
  async request(rawIdentifier: string, ip: string): Promise<{ devCode?: string }> {
    const id = normaliseIdentifier(rawIdentifier);
    const scope = keyedHash(id.value, this.cfg.otpPepper);
    await hitLimit(this.redis, `rl:ip:${ip}`, this.cfg.ipRequestsPerWindow, this.cfg.otpRequestWindowSeconds);
    await hitLimit(this.redis, `rl:otp:${scope}`, this.cfg.otpRequestsPerWindow, this.cfg.otpRequestWindowSeconds);
    await this.assertNotLocked(scope);

    const user = await this.users.findByIdentifier(id.value);
    if (!user || !user.memberships.some((m) => m.active)) return {};

    const code = generateCode(this.cfg.otpLength);
    await this.redis
      .multi()
      .set(`otp:${scope}`, keyedHash(code, this.cfg.otpPepper), "EX", this.cfg.otpTtlSeconds)
      .del(`otp:try:${scope}`)
      .exec();
    await this.sender.send(id.value, id.kind, code, this.cfg.otpTtlSeconds);
    this.log.log(`OTP issued for user ${user.id}`);
    return this.cfg.devEchoOtp ? { devCode: code } : {};
  }

  /** Checks a code. A code works once; too many wrong guesses lock the identifier. */
  async verify(rawIdentifier: string, code: string): Promise<User> {
    const id = normaliseIdentifier(rawIdentifier);
    const scope = keyedHash(id.value, this.cfg.otpPepper);
    await this.assertNotLocked(scope);

    const stored = await this.redis.get(`otp:${scope}`);
    const supplied = keyedHash(code.trim(), this.cfg.otpPepper);
    if (!stored || !safeEqualHex(stored, supplied)) {
      const tries = await this.redis.multi().incr(`otp:try:${scope}`).expire(`otp:try:${scope}`, this.cfg.otpTtlSeconds, "NX").exec();
      const count = Number(tries?.[0]?.[1] ?? 1);
      if (count >= this.cfg.otpMaxAttempts) {
        await this.redis.multi().set(`otp:lock:${scope}`, "1", "EX", this.cfg.otpLockSeconds).del(`otp:${scope}`, `otp:try:${scope}`).exec();
        this.log.warn(`Identifier locked after ${count} failed attempts`);
      }
      throw new UnauthorizedException({ error: "invalid_code", message: "That code is wrong or has expired." });
    }

    // Single use: delete before issuing anything, so a replay of the same code fails.
    const deleted = await this.redis.del(`otp:${scope}`, `otp:try:${scope}`);
    if (deleted === 0) throw new UnauthorizedException({ error: "invalid_code", message: "That code is wrong or has expired." });

    const user = await this.users.findByIdentifier(id.value);
    if (!user) throw new UnauthorizedException({ error: "invalid_code", message: "That code is wrong or has expired." });
    return user;
  }

  private async assertNotLocked(scope: string) {
    const ttl = await this.redis.ttl(`otp:lock:${scope}`);
    if (ttl > 0) {
      throw new HttpException(
        { error: "locked", message: "Too many wrong codes. Try again later.", retryAfterSeconds: ttl },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
