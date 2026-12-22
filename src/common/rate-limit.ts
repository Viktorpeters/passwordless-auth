import { HttpException, HttpStatus } from "@nestjs/common";
import Redis from "ioredis";

/**
 * Fixed-window counter in Redis (INCR + EXPIRE in one round trip).
 * Shared by every instance, so limits hold across a horizontally scaled fleet.
 */
export async function hitLimit(redis: Redis, key: string, limit: number, windowSeconds: number): Promise<void> {
  const res = await redis.multi().incr(key).expire(key, windowSeconds, "NX").ttl(key).exec();
  const count = Number(res?.[0]?.[1] ?? 0);
  const ttl = Number(res?.[2]?.[1] ?? windowSeconds);
  if (count > limit) {
    throw new HttpException(
      { error: "rate_limited", message: "Too many requests. Try again later.", retryAfterSeconds: ttl },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
