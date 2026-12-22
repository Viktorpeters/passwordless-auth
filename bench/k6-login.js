// Full sign-in flow under load: request a code, verify it, call /auth/me, refresh.
// Needs the server started with DEV_ECHO_OTP=true, SEED_SYNTHETIC_USERS and high
// rate limits (docker compose --profile bench does all of this). Never in production.
//
//   k6 run -e BASE_URL=http://localhost:3000 -e USERS=5000 bench/k6-login.js
import http from "k6/http";
import { check, fail } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:3000";
const USERS = Number(__ENV.USERS || 5000);
const loginDuration = new Trend("login_flow_duration", true);
const json = { headers: { "content-type": "application/json" } };

export const options = {
  scenarios: {
    sign_in: {
      executor: "ramping-arrival-rate",
      startRate: 10,
      timeUnit: "1s",
      preAllocatedVUs: 100,
      maxVUs: 400,
      stages: [
        { duration: "20s", target: 50 },
        { duration: "40s", target: 150 },
        { duration: "20s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:verify}": ["p(95)<300"],
    login_flow_duration: ["p(95)<800"],
  },
};

export default function () {
  const n = Math.floor(Math.random() * USERS);
  const identifier = `+234900${String(n).padStart(7, "0")}`;
  const t0 = Date.now();

  const r1 = http.post(`${BASE}/auth/otp/request`, JSON.stringify({ identifier }), { ...json, tags: { name: "request" } });
  if (!check(r1, { "code requested": (r) => r.status === 202 && r.json("devCode") })) fail("no code");

  const r2 = http.post(`${BASE}/auth/otp/verify`, JSON.stringify({ identifier, code: r1.json("devCode") }), { ...json, tags: { name: "verify" } });
  check(r2, { "signed in": (r) => r.status === 200 && r.json("status") === "authenticated" });
  if (r2.status !== 200) return;

  const r3 = http.get(`${BASE}/auth/me`, { headers: { authorization: `Bearer ${r2.json("accessToken")}` }, tags: { name: "me" } });
  check(r3, { "me ok": (r) => r.status === 200 });

  const r4 = http.post(`${BASE}/auth/refresh`, JSON.stringify({ refreshToken: r2.json("refreshToken") }), { ...json, tags: { name: "refresh" } });
  check(r4, { "refreshed": (r) => r.status === 200 });

  loginDuration.add(Date.now() - t0);
}
