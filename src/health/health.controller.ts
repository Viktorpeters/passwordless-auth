import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import Redis from "ioredis";
import { REDIS } from "../redis/redis.module";

@Controller()
export class HealthController {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Liveness: the process is up. */
  @Get("healthz")
  live() {
    return { ok: true };
  }

  /** Readiness: dependencies answer. Load balancers should route only to ready instances. */
  @Get("readyz")
  async ready() {
    try {
      await this.redis.ping();
      return { ok: true, redis: "up" };
    } catch {
      throw new ServiceUnavailableException({ ok: false, redis: "down" });
    }
  }
}
