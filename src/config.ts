/**
 * All configuration, read once and validated at startup.
 * The service refuses to boot with a weak or missing secret in production:
 * a default like "change_me" that silently ships is how tokens get forged.
 */
export interface AppConfig {
  nodeEnv: string;
  port: number;
  redisUrl: string;
  jwtSecret: string;
  otpPepper: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  otpTtlSeconds: number;
  otpLength: number;
  otpMaxAttempts: number;
  otpLockSeconds: number;
  otpRequestsPerWindow: number;
  otpRequestWindowSeconds: number;
  ipRequestsPerWindow: number;
  sender: "console" | "webhook";
  senderWebhookUrl?: string;
  devEchoOtp: boolean;
  syntheticUsers: number;
}

const int = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const prod = nodeEnv === "production";
  const jwtSecret = env.JWT_SECRET ?? (prod ? "" : "dev-only-secret-dev-only-secret-0000");
  const otpPepper = env.OTP_PEPPER ?? (prod ? "" : "dev-only-pepper-dev-only-pepper-0000");
  if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be set and at least 32 characters");
  if (otpPepper.length < 32) throw new Error("OTP_PEPPER must be set and at least 32 characters");
  const devEchoOtp = env.DEV_ECHO_OTP === "true";
  if (prod && devEchoOtp) throw new Error("DEV_ECHO_OTP must never be enabled in production");
  const syntheticUsers = int(env.SEED_SYNTHETIC_USERS, 0);
  if (prod && syntheticUsers > 0) throw new Error("SEED_SYNTHETIC_USERS must never be set in production");
  const sender = env.OTP_SENDER === "webhook" ? "webhook" : "console";
  if (sender === "webhook" && !env.OTP_WEBHOOK_URL) throw new Error("OTP_WEBHOOK_URL is required when OTP_SENDER=webhook");
  return {
    nodeEnv,
    port: int(env.PORT, 3000),
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    jwtSecret,
    otpPepper,
    accessTtlSeconds: int(env.ACCESS_TTL_SECONDS, 900),
    refreshTtlSeconds: int(env.REFRESH_TTL_SECONDS, 30 * 24 * 3600),
    otpTtlSeconds: int(env.OTP_TTL_SECONDS, 300),
    otpLength: int(env.OTP_LENGTH, 6),
    otpMaxAttempts: int(env.OTP_MAX_ATTEMPTS, 5),
    otpLockSeconds: int(env.OTP_LOCK_SECONDS, 900),
    otpRequestsPerWindow: int(env.OTP_REQUESTS_PER_WINDOW, 3),
    otpRequestWindowSeconds: int(env.OTP_REQUEST_WINDOW_SECONDS, 600),
    ipRequestsPerWindow: int(env.IP_REQUESTS_PER_WINDOW, 30),
    sender,
    senderWebhookUrl: env.OTP_WEBHOOK_URL,
    devEchoOtp,
    syntheticUsers,
  };
}

export const CONFIG = Symbol("CONFIG");
