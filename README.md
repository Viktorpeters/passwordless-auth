# passwordless-auth

[![CI/CD](https://github.com/viktorpeters/passwordless-auth/actions/workflows/ci.yml/badge.svg)](https://github.com/viktorpeters/passwordless-auth/actions/workflows/ci.yml)
[![Security](https://github.com/viktorpeters/passwordless-auth/actions/workflows/security.yml/badge.svg)](https://github.com/viktorpeters/passwordless-auth/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**A production-grade passwordless sign-in service.** Users prove they own a phone number or email with a one-time code. No passwords to leak, forget or reset.

Built with NestJS, TypeScript and Redis. Stateless app servers, so it scales horizontally behind a load balancer.

---

## Features

- **One-time codes** from the OS CSPRNG (`crypto.randomInt`), never `Math.random()`.
- **Only hashes at rest.** Codes and refresh tokens are stored as HMAC-SHA256 with a server-side pepper. A Redis dump leaks nothing usable.
- **Constant-time comparison** (`timingSafeEqual`), so response time never reveals a partial match.
- **Single-use codes**, a **5-minute lifetime**, and a **lockout** after repeated wrong guesses.
- **Rate limits** per identifier and per IP, shared across all instances through Redis, with `429` + `Retry-After`.
- **No account enumeration.** "Request a code" answers exactly the same whether or not the account exists.
- **Identifier normalisation.** `08012345678`, `+234 801 234 5678` and `2348012345678` are one person, so nobody dodges a limit by reformatting.
- **Rotating refresh tokens with reuse detection.** Every refresh burns the old token. If a burned token is replayed, the whole session family is revoked.
- **Instant logout and access revocation.** Access tokens are checked against their session family, and refresh re-checks organisation membership, so removed users lose access at once.
- **Multi-organisation accounts.** A person in several organisations picks one with a single-use, 2-minute ticket. Tokens are scoped to that organisation.
- **Pluggable delivery.** Console for development, a webhook for any SMS or email gateway in production.
- **Fails fast on bad config.** It will not boot in production with a missing or weak `JWT_SECRET`, or with dev-only flags switched on.

## How sign-in works

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant A as passwordless-auth
  participant R as Redis
  participant G as SMS / email gateway

  C->>A: POST /auth/otp/request { identifier }
  A->>R: rate limit (per IP, per identifier), lock check
  A->>R: SET otp:{hmac(id)} = hmac(code)  EX 300
  A->>G: send code
  A-->>C: 202 "If an account exists, a code has been sent."

  C->>A: POST /auth/otp/verify { identifier, code }
  A->>R: GET otp, constant-time compare, DEL (single use)
  alt one organisation
    A-->>C: 200 { accessToken, refreshToken, organisation }
  else several organisations
    A-->>C: 200 { status: select_organisation, ticket, organisations }
    C->>A: POST /auth/select-organisation { ticket, orgId }
    A-->>C: 200 { accessToken, refreshToken, organisation }
  end
```

## Refresh token rotation and reuse detection

```mermaid
flowchart LR
  L[Sign in] -->|family F| T1[refresh token 1]
  T1 -->|POST /auth/refresh| T2[refresh token 2]
  T2 -->|POST /auth/refresh| T3[refresh token 3]
  T1 -. replayed by an attacker .-> X[reuse detected:<br/>family F revoked,<br/>every token in it dies]
```

The check is a single atomic `HINCRBY` on the token's record, so of two simultaneous refreshes with the same token, exactly one succeeds. That case has its own test.

## API

| Method | Path | Body | Result |
|---|---|---|---|
| `POST` | `/auth/otp/request` | `{ identifier }` | `202`, always the same message |
| `POST` | `/auth/otp/verify` | `{ identifier, code }` | `200` tokens, or `select_organisation` with a ticket |
| `POST` | `/auth/select-organisation` | `{ ticket, orgId }` | `200` tokens for that organisation |
| `POST` | `/auth/refresh` | `{ refreshToken }` | `200` a new token pair (the old refresh token is burned) |
| `POST` | `/auth/logout` | Bearer token | `204`, revokes the whole session family |
| `GET` | `/auth/me` | Bearer token | `200` the signed-in user |
| `GET` | `/healthz` | | Liveness |
| `GET` | `/readyz` | | Readiness (checks Redis) |

Errors always look like `{ "error": "invalid_code", "message": "..." }`, and every `429` carries `Retry-After`.

## Quick start

```bash
cp .env.example .env     # then set JWT_SECRET and OTP_PEPPER: openssl rand -base64 48
docker compose up --build
```

Try it with the demo users (the code is printed in the API logs when `OTP_SENDER=console`):

```bash
curl -s -X POST localhost:3000/auth/otp/request -H 'content-type: application/json' \
  -d '{"identifier":"08010000002"}'
docker compose logs api | grep "your code is"
curl -s -X POST localhost:3000/auth/otp/verify -H 'content-type: application/json' \
  -d '{"identifier":"08010000002","code":"<code>"}'
```

| Demo user | Identifier | Organisations |
|---|---|---|
| Tunde Bello | `08010000002` | Northfield Academy (admin) |
| Ada Okafor | `08010000001` or `ada@example.com` | Northfield Academy and Lakeside College, so she picks one |

Without Docker: `npm install`, run a local Redis, then `npm run dev`.

## Configuration

Every variable is listed in [`.env.example`](.env.example) with its default and whether to keep it, leave it empty, or generate it. The important ones:

| Variable | Default | Notes |
|---|---|---|
| `JWT_SECRET` | none in production | At least 32 characters. The service refuses to start without it. |
| `OTP_PEPPER` | none in production | Keys the hashes of codes and refresh tokens. Different from `JWT_SECRET`. |
| `REDIS_URL` | `redis://localhost:6379` | Use `rediss://` for TLS on a managed Redis. |
| `OTP_SENDER` | `console` | `webhook` in production, with `OTP_WEBHOOK_URL`. |
| `TRUST_PROXY` | empty | Set to `1` behind one load balancer, so per-IP limits see the real client. |

## Plugging in your own users and SMS provider

The service depends on two small interfaces, so it can sit in front of any stack:

```ts
interface UserDirectory {
  findByIdentifier(identifier: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
}

interface OtpSender {
  send(to: string, kind: "phone" | "email", code: string, ttlSeconds: number): Promise<void>;
}
```

Implement `UserDirectory` over Postgres, Mongo or an existing user API, and `OtpSender` over Termii, Twilio, SES or a queue, then register them in `app.module.ts`. No auth logic changes.

## Testing

```bash
npm test          # 21 tests: unit + end-to-end through HTTP against a real Redis
npm run test:cov
```

The end-to-end suite covers: sign-in, phone formats, no enumeration, the multi-organisation ticket (including single use), single-use codes, lockout with `Retry-After`, rate limits, refresh rotation, reuse detection revoking the family, **concurrent refresh races**, logout, input validation and rejection of unknown fields, and a check that **no code or phone number appears in Redis in plain text**.

## Load testing (k6)

[`bench/k6-login.js`](bench/k6-login.js) drives the **whole flow** (request, verify, `/me`, refresh) at up to 150 sign-ins per second across 5,000 synthetic users. Its thresholds fail the build if more than 1% of requests fail, verify p95 goes above 300 ms, or the full flow's p95 goes above 800 ms.

```bash
docker compose --profile bench up -d api-bench
docker compose --profile bench run --rm k6
```

The bench profile turns on `DEV_ECHO_OTP` and `SEED_SYNTHETIC_USERS`. Both are rejected at startup when `NODE_ENV=production`.

## CI/CD

```mermaid
flowchart LR
  P[push / PR] --> T[lint · type-check<br/>unit + e2e with Redis<br/>coverage · build]
  T --> I[Docker build<br/>with layer cache]
  I --> K[k6 load test<br/>thresholds gate]
  I --> Z[OWASP ZAP<br/>DAST scan]
  K --> G{main?}
  Z --> G
  G -- yes --> R[push image to GHCR<br/>with SBOM + provenance]
  S[Security workflow] --- GL[gitleaks] & CQ[CodeQL] & NA[npm audit] & TR[Trivy image scan]
```

| Workflow | Trigger | Jobs |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | push, PR | Lint, type-check, tests against a Redis service container, coverage, build, Docker image, **k6 load test** against the image, **OWASP ZAP** scan of the running container, then on `main` **push to GHCR** with SBOM and provenance attestations. |
| [`security.yml`](.github/workflows/security.yml) | push, PR, weekly | **gitleaks** over full history, **CodeQL**, `npm audit` on production deps, **Trivy** image scan (fails on fixable HIGH/CRITICAL). |
| [`release.yml`](.github/workflows/release.yml) | tag `v*.*.*` | Semver-tagged images to GHCR and GitHub release notes. |
| [`dependabot.yml`](.github/dependabot.yml) | weekly | npm, Actions and Docker base image updates. |

The image is multi-stage, ships production dependencies only, runs as the non-root `node` user with `tini` as PID 1, and has a `HEALTHCHECK`. Security headers come from Helmet, plus a strict `Permissions-Policy` and `Cache-Control: no-store` on every response.

## Scaling notes

- **App servers are stateless.** All shared state (codes, attempts, locks, limits, token families) is in Redis, so you can run any number of instances behind a load balancer.
- **Redis is the hot path.** Every operation is O(1) and most are a single `MULTI` round trip. One Redis handles tens of thousands of sign-ins per second; beyond that, Redis Cluster shards by key.
- **Delivery is the real bottleneck.** SMS gateways have their own rate limits. In production, point the webhook at a queue so a gateway slowdown never blocks sign-in requests.

## License

[MIT](LICENSE) © Victor Ajayi
