# Commander Auth

Multi-tenant email OTP-as-a-Service. Third-party companies integrate over REST to
send and verify one-time codes for their own users.

This package is the API and delivery-worker half of the Commander Auth
repository. The site, console, and guide live in
[`../frontend`](../frontend). See the [root README](../README.md) for the branch
model and the three-terminal local setup.

- [Integration recipes](docs/integration.md) — copy-paste OTP code for Express, Next.js, and FastAPI
- [Architecture](docs/architecture.md) — modules, data ownership, delivery pipeline
- [Deployment](docs/deployment.md) — configuration, migrations, email providers, runbook
- [Botkeep deployment](docs/deployment-botkeep.md) — three workloads, environment, verification
- Interactive API documentation is served at `/docs` (spec at `/docs/json`).

## Architecture

A modular monolith: one deployable, hard module boundaries, extraction-ready.

```
src/
  platform/          config, db, redis, logging, errors, health, openapi, security
  modules/
    auth/            API keys and scopes
    clients/         tenant profile, status, branding
    otp/             challenge lifecycle, Redis Lua, HMAC, outbox
    notification/    email provider, templates, deliveries, retries
    usage/           event log, queries
  server.ts          HTTP entry point
  worker.ts          outbox relay and delivery retries
  migrate.ts         compiled migration entry point for deploy jobs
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
notification  -> clients    (branding lookup)
otp           -> platform   (owns the outbox and the handoff adapter)
```

The worker wires `otp.handoff` into `notification.worker` at the composition
root; neither module imports the other's internals.

## Stack

| Concern            | Choice                        |
| ------------------ | ----------------------------- |
| Runtime            | Node.js 24 LTS (minimum 22.9) |
| Language           | TypeScript (strict)           |
| HTTP               | Fastify 5                     |
| Validation         | Zod 4                         |
| Database           | PostgreSQL 17 + Drizzle ORM   |
| Cache / OTP store  | Redis 7                       |
| Email (local)      | Mailpit                       |
| Email (production) | Resend or Brevo               |
| Logging            | Pino                          |
| Tests              | Vitest                        |
| Lint / format      | Biome                         |

## Local development

```powershell
pnpm install
docker compose up -d
pnpm dev        # API in this terminal
pnpm worker     # delivery worker in a second terminal
```

| Service        | Address                            |
| -------------- | ---------------------------------- |
| API            | http://localhost:8080              |
| API docs       | http://localhost:8080/docs         |
| API metrics    | http://localhost:8080/metrics      |
| Worker metrics | http://localhost:9464/metrics      |
| Mailpit UI     | http://localhost:8025              |
| PostgreSQL     | localhost:5433 (`cauth` / `cauth`) |
| Redis          | localhost:6379                     |

Copy `.env.example` to `.env` and adjust as needed. `.env` is gitignored.

To use the React frontend during development, also add the Vite origin to the
same `.env`:

```dotenv
TRUSTED_ORIGINS=http://localhost:5173
```

Restart the API after changing it. See the [root README](../README.md) for the
three-terminal setup.

## Demo app

`demo/` holds a small browser page for the full flow: enter an email, read the
code in Mailpit, then verify it. The page calls a local Node server, which adds
the API key, so the key never reaches the browser.

```powershell
pnpm create-api-key -- --email admin@acme.test --label "demo app"
# Add the printed key to .env as CAUTH_API_KEY=...
pnpm demo
```

Open http://localhost:3000. The API and worker must already be running.
`CAUTH_API_URL` defaults to `http://127.0.0.1:8080` and `DEMO_PORT` to `3000`.
See [demo/README.md](demo/README.md) for details.

## Frontend

The tenant console and marketing site live in a separate React/Vite package,
[`../frontend`](../frontend). The API only serves `/v1`, `/docs`, health, and
metrics routes; it does not ship static UI.

When the frontend proxy fronts the API, set `TRUSTED_ORIGINS` to the frontend's
exact public origin so cookie-authenticated writes pass the CSRF check, and set
`TRUST_PROXY` to the proxy hop count or its IPs/CIDRs so rate limits use the
real client IP. `TRUST_PROXY=true` is rejected. Normally
`CORS_ALLOWED_ORIGINS` stays unset: the browser calls the frontend origin and
the frontend proxies `/v1` server-side.

See [Deployment](docs/deployment.md#server-and-hardening) for the variables and
[Botkeep deployment](docs/deployment-botkeep.md) for the three-workload setup.

## Environment

All variables are read at startup. The full table with defaults is in
[Deployment](docs/deployment.md#configuration). Names only:

| Group              | Variables                                                                                                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process            | `NODE_ENV`, `HOST`, `PORT`, `SERVER_PORT`, `LOG_LEVEL`, `LOG_PRETTY`                                                                                                                                                                                       |
| Database and cache | `DATABASE_URL`, `DATABASE_POOL_MAX`, `DATABASE_CONNECT_TIMEOUT_MS`, `REDIS_URL`                                                                                                                                                                            |
| HTTP               | `BODY_LIMIT_BYTES`, `REQUEST_TIMEOUT_MS`, `OPENAPI_ENABLED`, `CORS_ALLOWED_ORIGINS`, `TRUSTED_ORIGINS`, `TRUST_PROXY`                                                                                                                                      |
| Secrets            | `API_KEY_PEPPER`, `API_KEY_PEPPER_VERSION`, `OTP_HMAC_SECRET`, `OTP_HMAC_SECRET_VERSION`, `OTP_ENCRYPTION_KEY`                                                                                                                                             |
| OTP                | `OTP_TTL_SECONDS`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_RESENDS`, `OTP_RATE_LIMIT_CLIENT_PER_MINUTE`, `OTP_RATE_LIMIT_EMAIL_PER_HOUR`, `OTP_RATE_LIMIT_IP_PER_MINUTE`, `IDEMPOTENCY_TTL_SECONDS`                                    |
| Email              | `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `MAILPIT_API_URL`, `RESEND_API_KEY`, `BREVO_API_KEY`, `EMAIL_MAX_ATTEMPTS`, `EMAIL_RETRY_BASE_SECONDS`, `EMAIL_RETRY_MAX_SECONDS`                                                                       |
| Worker             | `WORKER_POLL_INTERVAL_MS`, `WORKER_BATCH_SIZE`, `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_LEASE_SECONDS`, `EMAIL_LEASE_SECONDS`, `WORKER_HEARTBEAT_SECONDS`, `WORKER_METRICS_PORT`                                                                                    |
| Ops and retention  | `OPS_HEARTBEAT_STALE_SECONDS`, `OPS_BACKLOG_WARN_SECONDS`, `RETENTION_ENABLED`, `RETENTION_INTERVAL_HOURS`, `RETENTION_INITIAL_DELAY_SECONDS`, `RETENTION_USAGE_DAYS`, `RETENTION_DELIVERIES_DAYS`, `RETENTION_VERIFICATIONS_DAYS`, `RETENTION_BATCH_SIZE` |
| Metrics            | `METRICS_ENABLED`, `METRICS_TOKEN`                                                                                                                                                                                                                         |
| Console sessions   | `CONSOLE_SIGNUP_ENABLED`, `SESSION_TTL_DAYS`, `SESSION_COOKIE_SECURE`                                                                                                                                                                                      |

`API_KEY_PEPPER`, `OTP_HMAC_SECRET`, and `OTP_ENCRYPTION_KEY` must be set before
the first start. `.env.example` shows how to generate each value. Never commit a
real secret.

## Commands

```powershell
pnpm dev              # start with watch mode
pnpm worker           # start the delivery worker with watch mode
pnpm typecheck        # tsc --noEmit
pnpm lint             # biome check
pnpm format           # biome check --write
pnpm test             # unit tests
pnpm test:integration # Testcontainers suites (requires Docker)
pnpm build            # compile to dist/
pnpm start            # run the compiled build
pnpm start:worker     # run the compiled delivery worker
pnpm db:generate      # generate a migration from schema changes
pnpm db:migrate       # apply migrations
pnpm db:migrate:prod  # apply migrations from the compiled build (dist/migrate.js)
pnpm db:studio        # open Drizzle Studio
pnpm retention        # delete rows past the retention windows (one-shot job)
pnpm ops:check        # heartbeat + outbox/delivery backlog snapshot; exit 1 if unhealthy
pnpm docker:build     # build the container image (commander-auth:local)
pnpm docker:build:staging # build the container image (commander-auth:staging)
pnpm seed             # create the demo tenant (idempotent)
pnpm create-api-key   # issue an API key for a client (prints it once)
pnpm peek-outbox      # decrypt and print pending OTP deliveries (local only)
pnpm demo             # run the browser demo at http://localhost:3000
```

Postgres is published on **5433**, not 5432, because a native PostgreSQL
installation commonly occupies 5432 on Windows. Change the mapping in
`docker-compose.yml` and `DATABASE_URL` if that does not apply to you.

## Container image

The `Dockerfile` produces one production image that runs the API, the worker,
the migrator, and the two one-shot maintenance jobs:

```powershell
docker build -t commander-auth:local .

docker run --rm --env-file .env commander-auth:local node dist/migrate.js  # migrations
docker run --env-file .env -p 8080:8080 commander-auth:local               # API (default CMD)
docker run --env-file .env -p 9464:9464 commander-auth:local node dist/worker.js  # worker + metrics
docker run --rm --env-file .env commander-auth:local node dist/retention.js  # retention job
docker run --rm --env-file .env commander-auth:local node dist/ops-check.js  # liveness/backlog check
```

The runtime stage is Node 24 Alpine with production dependencies only, runs as
the non-root `app` user, and carries `dist/` plus `drizzle/`. `node dist/server.js`
and `node dist/worker.js` are the same artifact, so a single tag is promoted
from staging to production. See [Deployment](docs/deployment.md#container-image)
for a Compose example and the migration-before-rollout sequence.

## Health

| Endpoint            | Meaning                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `GET /health/live`  | The process is running. No dependency checks.                                             |
| `GET /health/ready` | PostgreSQL and Redis both answer. Returns 503 and names the failing dependency otherwise. |

## Metrics

Both processes expose Prometheus text metrics:

| Process | Endpoint                                                |
| ------- | ------------------------------------------------------- |
| API     | `http://localhost:8080/metrics`                         |
| Worker  | `http://localhost:9464/metrics` (`WORKER_METRICS_PORT`) |

Set `METRICS_ENABLED=false` to disable both. Set `METRICS_TOKEN` to require
`Authorization: Bearer <token>` on each scrape. Without a token, keep the
endpoints reachable only from trusted networks.

Core series:

| Metric                                     | Meaning                                          |
| ------------------------------------------ | ------------------------------------------------ |
| `cauth_http_requests_total`                | Requests by method, route template, and status   |
| `cauth_http_request_duration_seconds`      | Request latency histogram                        |
| `cauth_http_errors_total`                  | Error responses by stable `code` and status      |
| `cauth_email_deliveries_total`             | Provider attempts: `sent`, `retry`, or `dead`    |
| `cauth_worker_heartbeat_timestamp_seconds` | Last successful worker heartbeat, as a Unix time |
| `cauth_process_*`, `cauth_nodejs_*`        | CPU, memory, GC, event loop, and runtime metrics |

Labels use route templates such as `/v1/otp/verifications/:id`, never raw URLs,
so cardinality stays bounded and ids or email addresses never appear.

Example scrape configuration:

```yaml
scrape_configs:
  - job_name: commander-auth-api
    static_configs:
      - targets: ["api:8080"]
  - job_name: commander-auth-worker
    static_configs:
      - targets: ["worker:9464"]
    # Only when METRICS_TOKEN is set:
    # authorization:
    #   type: Bearer
    #   credentials: <token>
```

Useful queries:

```promql
sum by (route, status) (rate(cauth_http_requests_total[5m]))
histogram_quantile(0.95, sum by (le, route) (rate(cauth_http_request_duration_seconds_bucket[5m])))
rate(cauth_email_deliveries_total{outcome="dead"}[5m])
time() - cauth_worker_heartbeat_timestamp_seconds
```

## API documentation

`@fastify/swagger` generates an OpenAPI 3.1 description from the route schemas:

| URL          | Content              |
| ------------ | -------------------- |
| `/docs`      | Swagger UI           |
| `/docs/json` | OpenAPI 3.1 document |

Every authenticated operation documents its bearer security requirement,
request body, success response, and RFC 9457 error responses. Set
`OPENAPI_ENABLED=false` to remove both routes from the build.

HTTP hardening is on by default: JSON request bodies are capped by
`BODY_LIMIT_BYTES`, slow requests by `REQUEST_TIMEOUT_MS`, and every response
carries `x-content-type-options`, `x-frame-options`, `referrer-policy`, and
`cache-control: no-store`.

## Authentication

Every non-health endpoint requires an API key. Bootstrap the first key with a
script; a key holding `keys:manage` can then list, create, and revoke keys over
the API.

```powershell
pnpm seed
pnpm create-api-key -- --email admin@acme.test --label "local dev" --scopes client:read
```

Pass the key as `Authorization: Bearer <key>` (or `X-API-Key: <key>`).

Key format: `cauth_<live|test>_<16 hex public id>_<64 hex secret>`. Only an
HMAC-SHA256 of the secret, keyed by `API_KEY_PEPPER`, is stored. The full key is
printed once at creation and cannot be recovered.

Scopes: `otp:write`, `otp:read`, `usage:read`, `keys:manage`, `client:read`,
`client:write`. Authentication failure returns a generic `401 UNAUTHORIZED` —
unknown, revoked, expired, and mismatched keys are indistinguishable. A
suspended tenant gets `403 CLIENT_SUSPENDED`; a key missing the required scope
gets `403 INSUFFICIENT_SCOPE`.

| Endpoint                  | Scope          | Purpose                                         |
| ------------------------- | -------------- | ----------------------------------------------- |
| `GET /v1/clients/me`      | `client:read`  | Profile of the authenticated tenant             |
| `PATCH /v1/clients/me`    | `client:write` | Update display name, logo URL, and brand colour |
| `GET /v1/api-keys`        | `keys:manage`  | List tenant keys and the caller's scopes        |
| `POST /v1/api-keys`       | `keys:manage`  | Create a key; scopes must be a subset of yours  |
| `DELETE /v1/api-keys/:id` | `keys:manage`  | Revoke a tenant key                             |

`PATCH /v1/clients/me` changes only the fields you send; `null` clears a field.
`POST /v1/api-keys` returns the full secret once. Without an explicit `scopes`
list, a new key inherits the caller's scopes, so it can never grant more than
the caller holds.

## OTP engine

| Endpoint                        | Scope       | Purpose                                  |
| ------------------------------- | ----------- | ---------------------------------------- |
| `POST /v1/otp/generate`         | `otp:write` | Create a verification and queue an email |
| `POST /v1/otp/resend`           | `otp:write` | Rotate the code for a verification       |
| `POST /v1/otp/verify`           | `otp:write` | Check a code                             |
| `GET /v1/otp/verifications`     | `otp:read`  | List recent verifications, newest first  |
| `GET /v1/otp/verifications/:id` | `otp:read`  | Current state of a verification          |

The list endpoint takes `limit` (default 20, max 100), an opaque `cursor` from
`nextCursor`, and an optional `status` filter.

```jsonc
// POST /v1/otp/generate
{ "email": "user@example.com", "metadata": { "orderId": "42" } }

// 201 Created
{ "id": "…", "status": "PENDING", "attempts": 0, "maxAttempts": 5,
  "resendCount": 0, "expiresAt": "…", "verifiedAt": null, "createdAt": "…" }
```

The code is never returned by the API. It is six digits, valid for five
minutes, and only its HMAC-SHA256 (keyed by `OTP_HMAC_SECRET`, bound to the
verification id) is written to Redis. Redis holds the challenge hash, attempt
counter, and TTL; an atomic Lua script compares, consumes on success, and
counts failures. The durable verification row lives in Postgres.

Delivery is queued in `otp.otp_outbox` in the same transaction as the
verification. The payload — recipient plus plaintext code — is encrypted with
AES-256-GCM using `OTP_ENCRYPTION_KEY`. The worker decrypts it in memory before
sending; `pnpm peek-outbox` prints pending deliveries locally.

Resending rotates the code inside the same verification: attempts reset, the
TTL restarts, the previous pending email is marked `SUPERSEDED`, and the old
code stops working. A new verification is only created by `generate`.

`generate` and `resend` accept an optional `Idempotency-Key` header (8–128
characters from `A-Z a-z 0-9 . _ : -`). The first request runs normally and
stores its response; retrying the same key with the same body replays that
response without creating another verification or email. A different body with
the same key returns `409 IDEMPOTENCY_KEY_REUSED`; a retry while the first
request is still running returns `409 IDEMPOTENCY_REQUEST_IN_PROGRESS` with
`Retry-After`. Keys expire after `IDEMPOTENCY_TTL_SECONDS` (default 24 hours),
and a failed operation releases its key so a retry is not stuck.

| Limit                        | Default | Env variable                       |
| ---------------------------- | ------- | ---------------------------------- |
| Code lifetime                | 5 min   | `OTP_TTL_SECONDS`                  |
| Attempts per code            | 5       | `OTP_MAX_ATTEMPTS`                 |
| Resend cooldown              | 30 s    | `OTP_RESEND_COOLDOWN_SECONDS`      |
| Resends per verification     | 3       | `OTP_MAX_RESENDS`                  |
| Generates/resends per client | 60/min  | `OTP_RATE_LIMIT_CLIENT_PER_MINUTE` |
| Per email address            | 5/hour  | `OTP_RATE_LIMIT_EMAIL_PER_HOUR`    |
| Per source IP                | 30/min  | `OTP_RATE_LIMIT_IP_PER_MINUTE`     |
| Idempotency key lifetime     | 24 h    | `IDEMPOTENCY_TTL_SECONDS`          |

Failure codes: `401 INVALID_CODE` (with attempts remaining), `429
TOO_MANY_ATTEMPTS` once the code is burned, `410 VERIFICATION_EXPIRED`, `409
VERIFICATION_NOT_ACTIVE`, `404 VERIFICATION_NOT_FOUND` (also used for another
tenant's id), and `429 RATE_LIMITED` with `Retry-After`. Verification is
idempotent: verifying an already-verified challenge returns success.

## Email delivery

`pnpm worker` runs the delivery loop. It has two independently retrying
stages, so a provider outage never blocks new OTP handoffs and a database
hiccup never burns provider attempts.

1. **Handoff** — claim an `otp.otp_outbox` row (`FOR UPDATE SKIP LOCKED`,
   leased), copy its encrypted payload into `notification.email_deliveries`,
   then complete the claim. A crash between steps is safe: the row is reclaimed
   after the lease and the upsert is idempotent on `outbox_id`.
2. **Send** — claim due deliveries, decrypt the payload in memory, render the
   tenant-branded email, call the provider, and record the result. Failures
   retry with exponential backoff (`EMAIL_RETRY_BASE_SECONDS` doubling, capped
   at `EMAIL_RETRY_MAX_SECONDS`) until `EMAIL_MAX_ATTEMPTS`, then the delivery
   is `DEAD`.

If a code is verified or rotated while its delivery is queued or in flight,
the delivery is marked `SUPERSEDED` and never sent. The email contains the
code, the expiry time, and the tenant's display name, logo, and brand color.

| Endpoint                           | Scope      | Purpose                               |
| ---------------------------------- | ---------- | ------------------------------------- |
| `GET /v1/notifications/deliveries` | `otp:read` | List delivery attempts for the tenant |

The list uses the same `limit`/`cursor` pagination as verifications and returns
no recipient, payload, or outbox id.

| Provider | When                     | Configuration                                       |
| -------- | ------------------------ | --------------------------------------------------- |
| Mailpit  | `EMAIL_PROVIDER=mailpit` | `MAILPIT_API_URL` (default `http://127.0.0.1:8025`) |
| Resend   | `EMAIL_PROVIDER=resend`  | `RESEND_API_KEY`, verified sending domain           |
| Brevo    | `EMAIL_PROVIDER=brevo`   | `BREVO_API_KEY`, a verified sender address          |

Local mail is visible at http://localhost:8025. In production, set `EMAIL_FROM`
to an address on a domain verified with Resend, or to a sender verified in
Brevo. Brevo accepts a single verified address and, until a domain is
authenticated, replaces its domain with a Brevo-owned one.

## Usage

Every generate, resend, verify, and delivered/failed email appends an event to
`usage.events`. Recording is fail-open: if the metrics insert fails, the OTP
request or delivery still succeeds. Events are denormalised and never joined
back to other modules' tables.

| Endpoint                | Scope        | Purpose                                          |
| ----------------------- | ------------ | ------------------------------------------------ |
| `GET /v1/usage/summary` | `usage:read` | Event counts for the authenticated tenant        |
| `GET /v1/usage/series`  | `usage:read` | Hourly or daily buckets, with empty hours zeroed |

`GET /v1/usage/series` takes the same `from`/`to` window plus
`interval=hour|day` (default `day`). Buckets are UTC and every event type is
present in each point. An hourly window is capped at seven days; a window
longer than a year is rejected.

```jsonc
// GET /v1/usage/summary?from=2026-01-01&to=2026-01-31
// `from` defaults to 30 days before `to`; the window cannot exceed a year.
{
  "clientId": "…",
  "from": "2026-01-01T00:00:00.000Z",
  "to": "2026-01-31T00:00:00.000Z",
  "total": 11,
  "counts": {
    "otp.generated": 4,
    "otp.resent": 0,
    "otp.verified": 3,
    "email.sent": 4,
    "email.failed": 0
  }
}
```

## Status

- [x] Phase 1 — foundation: config, compose, logging, error format, health checks
- [x] Phase 2 — clients: schema, migrations, repository, service, seed, tests
- [x] Phase 3 — auth: API keys, scopes, revocation, `GET /v1/clients/me`
- [x] Phase 4 — otp: generate, resend, verify, status, Redis Lua, encrypted outbox
- [x] Phase 5 — delivery: Mailpit/Resend/Brevo, branded templates, outbox worker, retries
- [x] Phase 6 — usage: event log, tenant-scoped summary, fire-and-forget recording
- [x] Phase 7 — hardening: OpenAPI, security headers, body limits, CI, docs
- [x] Phase 8 — packaging: multi-stage image, compiled migration job, staging dry run
- [x] Phase 9 — ops: retention jobs, worker heartbeat, heartbeat/backlog check
- [x] Phase 10 — idempotency: replay-safe generate/resend via `Idempotency-Key`
- [x] Phase 11 — metrics: Prometheus endpoints for API requests and worker delivery
- [x] Phase 12 — tenant console (now in the separate frontend package)

Post-V1: per-client email templates, load testing, and publishing the OpenAPI
document as a build artifact.
