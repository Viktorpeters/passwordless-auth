import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AppConfig, CONFIG, loadConfig } from "./config";
import { RedisModule } from "./redis/redis.module";
import { AuthController } from "./auth/auth.controller";
import { AuthGuard } from "./auth/auth.guard";
import { OtpService } from "./otp/otp.service";
import { TokenService } from "./tokens/token.service";
import { HealthController } from "./health/health.controller";
import { DEMO_USERS, InMemoryUserDirectory, USER_DIRECTORY, syntheticUsers } from "./users/user-directory";
import { ConsoleSender, OTP_SENDER, WebhookSender } from "./senders/otp-sender";

const config = loadConfig();

@Module({
  imports: [
    { module: class ConfigModule {}, global: true, providers: [{ provide: CONFIG, useValue: config }], exports: [CONFIG] },
    RedisModule,
    JwtModule.register({ secret: config.jwtSecret, signOptions: { algorithm: "HS256", issuer: "passwordless-auth" }, verifyOptions: { algorithms: ["HS256"], issuer: "passwordless-auth" } }),
  ],
  controllers: [AuthController, HealthController],
  providers: [
    OtpService,
    TokenService,
    AuthGuard,
    { provide: USER_DIRECTORY, useValue: new InMemoryUserDirectory([...DEMO_USERS, ...syntheticUsers(config.syntheticUsers)]) },
    {
      provide: OTP_SENDER,
      inject: [CONFIG],
      useFactory: (cfg: AppConfig) => (cfg.sender === "webhook" ? new WebhookSender(cfg.senderWebhookUrl!) : new ConsoleSender()),
    },
  ],
})
export class AppModule {}
