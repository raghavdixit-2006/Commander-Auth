# OTPaaS

Multi-tenant email OTP-as-a-Service. Third-party companies integrate over REST to
send and verify one-time codes for their own users.

## Architecture

A modular monolith: one deployable, hard module boundaries, extraction-ready.

```
src/
  platform/          config, db, redis, logging, errors, health
  modules/
    auth/            API keys and scopes
    clients/         tenant profile, status, branding
    otp/             challenge lifecycle, Redis Lua, HMAC, outbox
    notification/    email provider, templates, deliveries, retries
    usage/           event log, queries
  server.ts          HTTP entry point
  worker.ts          outbox relay and delivery retries
```

### Module rules

1. A module may import `platform/**` and another module's `index.ts`.
2. A module must never import another module's `internal/**` (enforced by Biome).
3. Each module owns its own tables. No cross-module table access or joins.
4. The dependency graph stays acyclic.

```
platform      <- everything
clients       -> platform
auth          -> clients    (status check, cached)
notification  -> clients    (branding, cached)
otp           -> notification (handoff only, via outbox)
usage         <- everyone   (fire-and-forget)
```

## Stack

| Concern            | Choice                      |
| ------------------ | --------------------------- |
| Runtime            | Node.js 24 LTS              |
| Language           | TypeScript (strict)         |
| HTTP               | Fastify 5                   |
| Validation         | Zod 4                       |
| Database           | PostgreSQL 17 + Drizzle ORM |
| Cache / OTP store  | Redis 7                     |
| Email (local)      | Mailpit                     |
| Email (production) | Resend                      |
| Logging            | Pino                        |
| Tests              | Vitest                      |
| Lint / format      | Biome                       |

## Local development

```powershell
pnpm install
docker compose up -d
pnpm dev
```

| Service    | Address                              |
| ---------- | ------------------------------------ |
| API        | http://localhost:8080                |
| Mailpit UI | http://localhost:8025                |
| PostgreSQL | localhost:5432 (`otpaas` / `otpaas`) |
| Redis      | localhost:6379                       |

Copy `.env.example` to `.env` and adjust as needed. `.env` is gitignored.

## Commands

```powershell
pnpm dev          # start with watch mode
pnpm typecheck    # tsc --noEmit
pnpm lint         # biome check
pnpm format       # biome check --write
pnpm test         # vitest run
pnpm build        # compile to dist/
pnpm start        # run the compiled build
```

## Health

| Endpoint            | Meaning                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `GET /health/live`  | The process is running. No dependency checks.                                             |
| `GET /health/ready` | PostgreSQL and Redis both answer. Returns 503 and names the failing dependency otherwise. |

## Status

- [x] Phase 1 — foundation: config, compose, logging, error format, health checks
- [ ] Phase 2 — clients: tenant profile, status, branding
- [ ] Phase 3 — auth: API keys, scopes, revocation
- [ ] Phase 4 — otp: generate, resend, verify, Redis Lua, outbox
- [ ] Phase 5 — notification: Mailpit, Resend, retries
- [ ] Phase 6 — usage: event recording and queries
- [ ] Phase 7 — hardening: failure injection, load tests, OpenAPI
