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
auth          -> clients    (status check per request; no cache in V1)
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
| PostgreSQL | localhost:5433 (`otpaas` / `otpaas`) |
| Redis      | localhost:6379                       |

Copy `.env.example` to `.env` and adjust as needed. `.env` is gitignored.

## Commands

```powershell
pnpm dev              # start with watch mode
pnpm typecheck        # tsc --noEmit
pnpm lint             # biome check
pnpm format           # biome check --write
pnpm test             # unit tests
pnpm test:integration # Testcontainers suites (requires Docker)
pnpm build            # compile to dist/
pnpm start            # run the compiled build
pnpm db:generate      # generate a migration from schema changes
pnpm db:migrate       # apply migrations
pnpm db:studio        # open Drizzle Studio
pnpm seed             # create the demo tenant (idempotent)
pnpm create-api-key   # issue an API key for a client (prints it once)
```

Postgres is published on **5433**, not 5432, because a native PostgreSQL
installation commonly occupies 5432 on Windows. Change the mapping in
`docker-compose.yml` and `DATABASE_URL` if that does not apply to you.

## Health

| Endpoint            | Meaning                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `GET /health/live`  | The process is running. No dependency checks.                                             |
| `GET /health/ready` | PostgreSQL and Redis both answer. Returns 503 and names the failing dependency otherwise. |

## Authentication

Every non-health endpoint requires an API key. Admin-provisioned keys are
created with a script; there is no self-service key endpoint in V1.

```powershell
pnpm seed
pnpm create-api-key -- --email admin@acme.test --label "local dev" --scopes client:read
```

Pass the key as `Authorization: Bearer <key>` (or `X-API-Key: <key>`).

Key format: `otpaas_<live|test>_<16 hex public id>_<64 hex secret>`. Only an
HMAC-SHA256 of the secret, keyed by `API_KEY_PEPPER`, is stored. The full key is
printed once at creation and cannot be recovered.

Scopes: `otp:write`, `otp:read`, `usage:read`, `keys:manage`, `client:read`,
`client:write`. Authentication failure returns a generic `401 UNAUTHORIZED` —
unknown, revoked, expired, and mismatched keys are indistinguishable. A
suspended tenant gets `403 CLIENT_SUSPENDED`; a key missing the required scope
gets `403 INSUFFICIENT_SCOPE`.

| Endpoint             | Auth          | Purpose                          |
| -------------------- | ------------- | -------------------------------- |
| `GET /v1/clients/me` | `client:read` | Profile of the authenticated key |

## Status

- [x] Phase 1 — foundation: config, compose, logging, error format, health checks
- [x] Phase 2 — clients: schema, migrations, repository, service, seed, tests
- [x] Phase 3 — auth: API keys, scopes, revocation, `GET /v1/clients/me`
- [ ] Phase 4 — otp: generate, resend, verify, Redis Lua, outbox
- [ ] Phase 5 — notification: Mailpit, Resend, retries
- [ ] Phase 6 — usage: event recording and queries
- [ ] Phase 7 — hardening: failure injection, load tests, OpenAPI
