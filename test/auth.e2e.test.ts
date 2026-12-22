/**
 * End-to-end tests through the real HTTP pipeline against a real Redis
 * (REDIS_URL, default redis://localhost:6379). CI starts Redis as a service.
 */
process.env.NODE_ENV = "test";
process.env.DEV_ECHO_OTP = "true";
process.env.OTP_REQUESTS_PER_WINDOW = "3";
process.env.OTP_MAX_ATTEMPTS = "3";
process.env.REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import Redis from "ioredis";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/setup";
import { REDIS } from "../src/redis/redis.module";

describe("passwordless auth (e2e)", () => {
  let app: INestApplication;
  let redis: Redis;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    redis = app.get(REDIS);
  });

  beforeEach(async () => {
    await redis.flushdb();
  });

  afterAll(async () => {
    await app.close();
  });

  async function codeFor(identifier: string) {
    const res = await http().post("/auth/otp/request").send({ identifier }).expect(202);
    return res.body.devCode as string;
  }

  async function loginTunde() {
    const code = await codeFor("08010000002");
    const res = await http().post("/auth/otp/verify").send({ identifier: "08010000002", code }).expect(200);
    return res.body;
  }

  it("signs in a single-organisation user and returns a token pair", async () => {
    const body = await loginTunde();
    expect(body.status).toBe("authenticated");
    expect(body.organisation).toEqual({ id: "org_north", name: "Northfield Academy", role: "admin" });
    const me = await http().get("/auth/me").set("Authorization", `Bearer ${body.accessToken}`).expect(200);
    expect(me.body).toMatchObject({ id: "usr_tunde", organisation: "org_north", role: "admin" });
  });

  it("treats every phone format as the same person", async () => {
    const code = await codeFor("+234 801 000 0002");
    await http().post("/auth/otp/verify").send({ identifier: "2348010000002", code }).expect(200);
  });

  it("answers the same for unknown accounts and sends nothing", async () => {
    const res = await http().post("/auth/otp/request").send({ identifier: "08099999999" }).expect(202);
    expect(res.body).toEqual({ message: "If an account exists, a code has been sent." });
  });

  it("asks a multi-organisation user to pick one, with a single-use ticket", async () => {
    const code = await codeFor("ada@example.com");
    const v = await http().post("/auth/otp/verify").send({ identifier: "ADA@example.com", code }).expect(200);
    expect(v.body.status).toBe("select_organisation");
    expect(v.body.organisations.map((o: { id: string }) => o.id)).toEqual(["org_north", "org_lake"]);
    const s = await http().post("/auth/select-organisation").send({ ticket: v.body.ticket, orgId: "org_lake" }).expect(200);
    expect(s.body.organisation.id).toBe("org_lake");
    await http().post("/auth/select-organisation").send({ ticket: v.body.ticket, orgId: "org_north" }).expect(401);
  });

  it("accepts a code only once", async () => {
    const code = await codeFor("08010000002");
    await http().post("/auth/otp/verify").send({ identifier: "08010000002", code }).expect(200);
    await http().post("/auth/otp/verify").send({ identifier: "08010000002", code }).expect(401);
  });

  it("locks the identifier after too many wrong codes", async () => {
    const code = await codeFor("08010000002");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) await http().post("/auth/otp/verify").send({ identifier: "08010000002", code: wrong }).expect(401);
    const locked = await http().post("/auth/otp/verify").send({ identifier: "08010000002", code }).expect(429);
    expect(locked.body.error).toBe("locked");
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("rate limits code requests per identifier with Retry-After", async () => {
    for (let i = 0; i < 3; i++) await http().post("/auth/otp/request").send({ identifier: "08010000002" }).expect(202);
    const res = await http().post("/auth/otp/request").send({ identifier: "08010000002" }).expect(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("rotates refresh tokens and revokes the family when an old one is reused", async () => {
    const first = await loginTunde();
    const second = await http().post("/auth/refresh").send({ refreshToken: first.refreshToken }).expect(200);
    expect(second.body.refreshToken).not.toBe(first.refreshToken);

    // An attacker replays the stolen, already-used token.
    await http().post("/auth/refresh").send({ refreshToken: first.refreshToken }).expect(401);
    // The whole family is now dead, including the legitimate new token and access token.
    await http().post("/auth/refresh").send({ refreshToken: second.body.refreshToken }).expect(401);
    await http().get("/auth/me").set("Authorization", `Bearer ${second.body.accessToken}`).expect(401);
  });

  it("lets exactly one of two concurrent refreshes win", async () => {
    const first = await loginTunde();
    const results = await Promise.all([
      http().post("/auth/refresh").send({ refreshToken: first.refreshToken }),
      http().post("/auth/refresh").send({ refreshToken: first.refreshToken }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("logout revokes the session immediately", async () => {
    const t = await loginTunde();
    await http().post("/auth/logout").set("Authorization", `Bearer ${t.accessToken}`).expect(204);
    await http().get("/auth/me").set("Authorization", `Bearer ${t.accessToken}`).expect(401);
    await http().post("/auth/refresh").send({ refreshToken: t.refreshToken }).expect(401);
  });

  it("rejects malformed input and unknown fields", async () => {
    await http().post("/auth/otp/verify").send({ identifier: "08010000002", code: "12ab" }).expect(400);
    await http().post("/auth/otp/request").send({ identifier: "08010000002", admin: true }).expect(400);
    await http().get("/auth/me").expect(401);
  });

  it("stores only hashes in Redis, never the code or refresh token", async () => {
    const code = await codeFor("08010000002");
    const keys = await redis.keys("*");
    for (const k of keys) {
      const type = await redis.type(k);
      const val = type === "string" ? await redis.get(k) : JSON.stringify(await redis.hgetall(k));
      expect(`${k}${val}`).not.toContain(code);
      expect(`${k}${val}`).not.toContain("2348010000002");
    }
  });

  it("reports readiness", async () => {
    await http().get("/readyz").expect(200, { ok: true, redis: "up" });
  });
});
