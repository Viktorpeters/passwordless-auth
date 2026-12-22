import { Body, Controller, Get, HttpCode, Inject, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { OtpService } from "../otp/otp.service";
import { TokenService } from "../tokens/token.service";
import { USER_DIRECTORY, UserDirectory } from "../users/user-directory";
import { RefreshDto, RequestOtpDto, SelectOrgDto, VerifyOtpDto } from "./dto/auth.dto";
import { AuthGuard, AuthedRequest } from "./auth.guard";

@Controller("auth")
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    @Inject(USER_DIRECTORY) private readonly users: UserDirectory,
  ) {}

  /** Step 1: ask for a code. The answer is identical whether or not the account exists. */
  @Post("otp/request")
  @HttpCode(202)
  async requestOtp(@Body() dto: RequestOtpDto, @Req() req: Request) {
    const { devCode } = await this.otp.request(dto.identifier, req.ip ?? "unknown");
    return { message: "If an account exists, a code has been sent.", ...(devCode ? { devCode } : {}) };
  }

  /** Step 2: prove you own the phone or email. One organisation: tokens. Several: pick one. */
  @Post("otp/verify")
  @HttpCode(200)
  async verifyOtp(@Body() dto: VerifyOtpDto) {
    const user = await this.otp.verify(dto.identifier, dto.code);
    const active = user.memberships.filter((m) => m.active);
    if (active.length === 1) return { status: "authenticated", ...(await this.tokens.issue(user, active[0]!)) };
    return {
      status: "select_organisation",
      ticket: await this.tokens.createSelectionTicket(user.id),
      organisations: active.map((m) => ({ id: m.orgId, name: m.orgName, role: m.role })),
    };
  }

  /** Step 2b: for people who belong to several organisations. The ticket works once, for 2 minutes. */
  @Post("select-organisation")
  @HttpCode(200)
  async selectOrganisation(@Body() dto: SelectOrgDto) {
    const userId = await this.tokens.redeemSelectionTicket(dto.ticket);
    const user = await this.users.findById(userId);
    const membership = user?.memberships.find((m) => m.orgId === dto.orgId && m.active);
    if (!user || !membership) throw new UnauthorizedException({ error: "not_a_member", message: "You are not a member of that organisation." });
    return { status: "authenticated", ...(await this.tokens.issue(user, membership)) };
  }

  @Post("refresh")
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto) {
    return this.tokens.rotate(dto.refreshToken);
  }

  /** Revokes this session's whole token family, everywhere, at once. */
  @Post("logout")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(@Req() req: AuthedRequest) {
    await this.tokens.revokeFamily(req.auth.fam);
  }

  @Get("me")
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthedRequest) {
    const user = await this.users.findById(req.auth.sub);
    return { id: req.auth.sub, name: user?.name, organisation: req.auth.org, role: req.auth.role };
  }
}
