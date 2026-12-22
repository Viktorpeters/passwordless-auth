import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { AccessClaims, TokenService } from "../tokens/token.service";

export type AuthedRequest = Request & { auth: AccessClaims };

/** Verifies the Bearer JWT and that its token family has not been revoked (logout, reuse, removal). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const [scheme, token] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) throw new UnauthorizedException({ error: "missing_token", message: "Sign in first." });
    const claims = await this.tokens.verifyAccess(token);
    if (!(await this.tokens.isFamilyActive(claims.fam))) throw new UnauthorizedException({ error: "invalid_token", message: "Sign in again." });
    req.auth = claims;
    return true;
  }
}
