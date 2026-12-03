# Deployment

This document covers running Commander Auth outside local development: configuration,
processes, migrations, email-provider setup, health checks, and the on-call
runbook.

## Processes

Build once, then run two processes from the same artifact:

```bash
pnpm install --frozen-lockfile
pnpm build

node dist/server.js   # API
node dist/worker.js   # delivery worker
```

They share `DATABASE_URL` and `REDIS_URL`. Run **both**; without the worker,
verifications are created and emails never leave the outbox.

The same two entry points are the default and an override in the container
image (see [Container image](#container-image)). The artifact is identical
across environments; only the command and configuration differ.

| Process | Scale signal                  | Notes                                                |
| ------- | ----------------------------- | ---------------------------------------------------- |
| API     | Request rate / CPU            | Stateless; scale horizontally behind a load balancer |
| Worker  | Outbox backlog / email volume | Multiple replicas are safe (`SKIP LOCKED` + leases)  |

Use a process supervisor (systemd, Kubernetes Deployment, ECS service, Fly
Machines, Render, etc.) so a crashed process is restarted.

## Container image

The `Dockerfile` builds one multi-stage image from Node 24 Alpine. The runtime
stage contains production dependencies only, runs as the non-root `app` user,
and ships `dist/` plus `drizzle/`. No secrets or `.env` file are baked in.

```bash
docker build -t commander-auth:local .

# Apply migrations first, using the same tag.
docker run --rm --env-file .env commander-auth:local node dist/migrate.js

# API (the image's default CMD).
docker run --env-file .env -p 8080:8080 commander-auth:local

# Worker. Publish 9464 only on the monitoring network.
docker run --env-file .env -p 9464:9464 commander-auth:local node dist/worker.js

# One-shot maintenance jobs (run from cron / a scheduled task / a K8s Job).
docker run --rm --env-file .env commander-auth:local node dist/retention.js
docker run --rm --env-file .env commander-auth:local node dist/ops-check.js
```

A Compose overlay for local staging/bundled runs:

```yaml
services:
  api:
    image: commander-auth:local
    env_file: .env
    environment:
      NODE_ENV: production
      DATABASE_URL: postgres://cauth:cauth@postgres:5432/cauth
      REDIS_URL: redis://redis:6379
      MAILPIT_API_URL: http://mailpit:8025
    ports:
      - "8080:8080"
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  worker:
    image: commander-auth:local
    command: ["node", "dist/worker.js"]
    env_file: .env
    environment:
      # Same values as api.
      NODE_ENV: production
      DATABASE_URL: postgres://cauth:cauth@postgres:5432/cauth
      REDIS_URL: redis://redis:6379
      MAILPIT_API_URL: http://mailpit:8025
    ports:
      - "9464:9464"
    depends_on:
      api:
        condition: service_started
```

Notes:

- Use service DNS names (`postgres`, `redis`, `mailpit`) on the Compose
  network. Published ports bound to `127.0.0.1` are not reachable through
  `host.docker.internal`.
- Do not run the migration job as a long-lived service. Run it as a one-shot
  job or init container before the API and worker roll out.
- `DATABASE_URL`, `REDIS_URL`, and `MAILPIT_API_URL`/`RESEND_API_KEY` must be
  overridden for the target network; `--env-file` alone keeps the localhost
  values from `.env`.

## Configuration

All variables are validated at boot with Zod; the process exits with a list of
problems if anything is missing or malformed. See `.env.example` for a
copy-paste template.

### Required

| Variable             | Notes                                                       |
| -------------------- | ----------------------------------------------------------- |
| `DATABASE_URL`       | PostgreSQL 17 connection string                             |
| `DATABASE_POOL_MAX`  | Connections per process; default `10` (see below)           |
| `REDIS_URL`          | Redis 7 connection string                                   |
| `API_KEY_PEPPER`     | At least 32 characters; HMAC key for stored API key secrets |
| `OTP_HMAC_SECRET`    | At least 32 characters; HMAC key for OTP codes              |
| `OTP_ENCRYPTION_KEY` | Exactly 64 hex characters (32 bytes); AES-256-GCM key       |

Generate secrets with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep them in a secret manager. Rotating them has consequences — see
[Secret rotation](#secret-rotation).

Each API or worker process opens at most `DATABASE_POOL_MAX` connections
(default `10`). Managed plans cap connections: a Supabase free project allows 60
database connections and 200 pooler clients with a default pool of 15 per
database. Two processes at 10 each leave plenty of headroom. When using the
Supabase shared pooler, use **session mode** on port `5432` (not transaction mode
on `6543`) so prepared statements keep working, and add `?sslmode=require`.

Recent `pg` versions verify the certificate chain for `sslmode=require`, and
Supabase's root certificate is not in Node's trust store. Add
`&uselibpqcompat=true` to keep the older libpq meaning (encrypt without
verifying), or install Supabase's CA certificate. Without one of the two,
connections fail with `SELF_SIGNED_CERT_IN_CHAIN`.

Supabase also reserves the `auth` schema for Supabase Auth. The app's API-key
tables therefore live in a schema named `app_auth`, which keeps the default
`postgres` database usable and makes every table visible in the Supabase Table
Editor. Point `DATABASE_URL` at `/postgres`; no extra database is needed.

If you previously created a separate database, it can be dropped. Nothing in the
app depends on it.

### Server and hardening

| Variable               | Default     | Notes                                                                             |
| ---------------------- | ----------- | --------------------------------------------------------------------------------- |
| `NODE_ENV`             | development | Set to `production` outside local development                                     |
| `HOST`                 | `0.0.0.0`   | Bind address                                                                      |
| `PORT`                 | `8080`      | API port                                                                          |
| `LOG_LEVEL`            | `info`      | Pino level                                                                        |
| `LOG_PRETTY`           | `true`      | Human-readable logs outside production; always JSON in production                 |
| `BODY_LIMIT_BYTES`     | `65536`     | Maximum JSON request body                                                         |
| `REQUEST_TIMEOUT_MS`   | `30000`     | Maximum time to receive a full request; `0` disables                              |
| `OPENAPI_ENABLED`      | `true`      | `/docs/json` and `/docs`; set `false` for a private API                           |
| `DASHBOARD_ENABLED`    | `true`      | Tenant console at `/dashboard`; set `false` for a private API                     |
| `CORS_ALLOWED_ORIGINS` | unset       | Comma-separated browser origins allowed cross-origin; blank is same-origin only   |
| `TRUSTED_ORIGINS`      | unset       | Exact http(s) origins allowed to send cookie-authenticated writes through a proxy |
| `TRUST_PROXY`          | `false`     | Reverse-proxy hops, or a comma-separated list of proxy IPs/CIDRs; never `true`    |

`SERVER_PORT` is accepted as a fallback when `PORT` is unset, for hosts such as
Botkeep that inject the assigned HTTP port under that name.

A frontend proxy puts the browser on a different origin from the API. Set
`TRUSTED_ORIGINS` to the proxy's exact public origin (no wildcard, path, or
query) so console sign-in and other cookie-authenticated writes pass the CSRF
check. Same-host requests still pass without it.

Set `TRUST_PROXY` so Fastify derives the client IP from `X-Forwarded-For`
instead of the proxy's address; per-IP rate limits and request logs use that
derived value. Use the number of proxies in front of the API, or name their
IPs/CIDRs. To find the hop count, compare the `X-Forwarded-For` value the app
sees with the real client IP. Never set `TRUST_PROXY=true`: trusting every
upstream lets a client spoof the header and dodge rate limits.

### OTP engine

| Variable                           | Default | Notes                                   |
| ---------------------------------- | ------- | --------------------------------------- |
| `OTP_HMAC_SECRET_VERSION`          | `1`     | Stored per challenge; bump on rotation  |
| `OTP_TTL_SECONDS`                  | `300`   | Code lifetime                           |
| `OTP_MAX_ATTEMPTS`                 | `5`     | Wrong-code attempts before invalidation |
| `OTP_RESEND_COOLDOWN_SECONDS`      | `30`    | Minimum gap between resends             |
| `OTP_MAX_RESENDS`                  | `3`     | Resends per verification                |
| `OTP_RATE_LIMIT_CLIENT_PER_MINUTE` | `60`    | Generates/resends per tenant            |
| `OTP_RATE_LIMIT_EMAIL_PER_HOUR`    | `5`     | Per recipient address                   |
| `OTP_RATE_LIMIT_IP_PER_MINUTE`     | `30`    | Per source IP (respects `trustProxy`)   |
| `IDEMPOTENCY_TTL_SECONDS`          | `86400` | Replay window for `Idempotency-Key`     |

### Email and worker

| Variable                   | Default                         | Notes                                                |
| -------------------------- | ------------------------------- | ---------------------------------------------------- |
| `EMAIL_PROVIDER`           | `mailpit`                       | `mailpit` locally, `resend` or `brevo` in production |
| `EMAIL_FROM`               | `no-reply@commander-auth.local` | Verified Resend domain, or a verified Brevo sender   |
| `EMAIL_FROM_NAME`          | `Commander Auth`                | Sender name and fallback brand name                  |
| `MAILPIT_API_URL`          | `http://127.0.0.1:8025`         | Mailpit HTTP API base URL                            |
| `RESEND_API_KEY`           | —                               | Required when `EMAIL_PROVIDER=resend`                |
| `BREVO_API_KEY`            | —                               | Required when `EMAIL_PROVIDER=brevo`                 |
| `EMAIL_MAX_ATTEMPTS`       | `5`                             | Provider attempts before `DEAD`                      |
| `EMAIL_RETRY_BASE_SECONDS` | `5`                             | First backoff delay, doubled per attempt             |
| `EMAIL_RETRY_MAX_SECONDS`  | `300`                           | Backoff cap                                          |
| `WORKER_POLL_INTERVAL_MS`  | `2000`                          | Worker loop interval                                 |
| `WORKER_BATCH_SIZE`        | `20`                            | Rows claimed per stage per pass                      |
| `OUTBOX_MAX_ATTEMPTS`      | `10`                            | Handoff claims before `DEAD`                         |
| `OUTBOX_LEASE_SECONDS`     | `60`                            | Outbox claim lease                                   |
| `EMAIL_LEASE_SECONDS`      | `60`                            | In-flight provider-send lease                        |

### Ops and retention

| Variable                          | Default | Notes                                              |
| --------------------------------- | ------- | -------------------------------------------------- |
| `WORKER_HEARTBEAT_SECONDS`        | `10`    | Heartbeat refresh; TTL is three intervals          |
| `OPS_HEARTBEAT_STALE_SECONDS`     | `60`    | Ops check fails when the heartbeat is older        |
| `OPS_BACKLOG_WARN_SECONDS`        | `300`   | Ops check fails when a pending outbox row is older |
| `RETENTION_USAGE_DAYS`            | `90`    | `usage.events` window                              |
| `RETENTION_DELIVERIES_DAYS`       | `30`    | `notification.email_deliveries` window             |
| `RETENTION_VERIFICATIONS_DAYS`    | `30`    | `otp.verifications` window                         |
| `RETENTION_BATCH_SIZE`            | `1000`  | Rows deleted per batch, per table                  |
| `RETENTION_ENABLED`               | `true`  | Worker runs retention on a timer                   |
| `RETENTION_INTERVAL_HOURS`        | `24`    | Gap between automatic passes                       |
| `RETENTION_INITIAL_DELAY_SECONDS` | `300`   | Wait before the first pass, so migrations finish   |

### Metrics

| Variable              | Default | Notes                                                        |
| --------------------- | ------- | ------------------------------------------------------------ |
| `METRICS_ENABLED`     | `true`  | Serves `/metrics` on the API and the worker metrics server   |
| `METRICS_TOKEN`       | —       | When set, scrapes require `Authorization: Bearer <token>`    |
| `WORKER_METRICS_PORT` | `9464`  | Worker-only metrics port; publish only on the monitoring net |

## Email provider

### Local (Mailpit)

`docker compose up -d` starts Mailpit. The default configuration already
points at it:

```
EMAIL_PROVIDER=mailpit
MAILPIT_API_URL=http://127.0.0.1:8025
```

Mail is visible at <http://localhost:8025>.

### Production (Resend)

1. Create a Resend account and add your sending domain.
2. Add the DNS records Resend requires (SPF/DKIM, and DMARC for best
   deliverability). Wait for domain verification.
3. Create an API key with send permission.
4. Configure:

```
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_...
EMAIL_FROM=no-reply@your-verified-domain.com
EMAIL_FROM_NAME=Your Product
```

5. Send one real OTP through the API and confirm it arrives.

A 403 from Resend usually means the domain is not verified or the `from`
address is not on the verified domain. Inspect `last_error` on the delivery
row.

### Production (Brevo, no domain required)

Brevo can send before you own a domain. It verifies a single sender address
instead of a whole domain.

1. Create a Brevo account and finish account activation. Brevo may ask for a
   phone number before it approves sending.
2. Open **Settings → Senders, Domains, IPs → Senders → Add a sender**. Enter an
   address you can read, then enter the 6-digit code Brevo emails you.
3. Open **Settings → SMTP & API → API Keys** and create a v3 key. It starts with
   `xkeysib-`. This is not the SMTP key.
4. Configure:

```
EMAIL_PROVIDER=brevo
BREVO_API_KEY=xkeysib-...
EMAIL_FROM=you@example.com
EMAIL_FROM_NAME=Your Product
```

5. Send one real OTP and confirm it arrives.

While the sender domain is not authenticated, Brevo replaces the domain part
of the From address with its own, for example
`you@5000001.t-sender-sib.com`. Delivery still works, but users see an
unfamiliar address. Authenticate a domain when you have one and Brevo uses
your address unchanged.

The free plan allows 300 emails per day. A 401 means the API key is wrong.
`permission_denied` or "SMTP account is not yet activated" means the Brevo
account is not approved for sending yet. In a delivery row, check `last_error`.

## Tenant dashboard

The API serves a tenant console at `/dashboard`. It is four static files
(HTML, CSS, JS, and a generated `config.js`) in `public/dashboard/`, loaded into
memory at startup. There is no build step and the page makes no external
requests. Set `DASHBOARD_ENABLED=false` to remove the routes.

The console can also be hosted on Vercel while the API runs on Botkeep. In that
split setup the API needs `CORS_ALLOWED_ORIGINS` set to the console origin, and
the console gets `CAUTH_API_BASE_URL` at build time. See
[Split deployment](split-deployment.md) for the branch model, host settings, and
CORS verification.

The console keeps the API key in `sessionStorage` and calls the API's `/v1`
endpoints. It does not ship with a key of its own. For the full feature set the
key needs `client:read`, `client:write`, `usage:read`, `otp:read`, and
`keys:manage`; a narrower key can sign in but the pages it cannot read show an
error.

A strict Content-Security-Policy blocks inline scripts, frames, and third-party
origins. The API-served copy uses `connect-src 'self'`; the Vercel copy allows
HTTPS API origins. The key still travels in a request header, so serve the
dashboard over HTTPS like the API. The image copies `public/` into the runtime
stage, so the console ships with the API artifact; no extra container or static
host is needed.

## Database migrations

Migrations are Drizzle SQL files under `drizzle/` and are applied from the
repository:

```bash
DATABASE_URL=postgres://... pnpm db:migrate
```

With the container image, run the compiled migrator instead (no dev
dependencies or `drizzle-kit` in the runtime stage):

```bash
docker run --rm -e DATABASE_URL=postgres://... commander-auth:local node dist/migrate.js
```

Run migrations **before** rolling out a new API/worker version. The schema is
additive; a rolling deploy of old and new processes is safe as long as the
migration is applied first.

Do not run `db:generate` in production; generate migrations locally and review
the SQL.

## Retention

The worker deletes old rows automatically. It runs one pass 5 minutes after
start, then every 24 hours (`RETENTION_INTERVAL_HOURS`). This needs no separate
cron service on a host such as Botkeep.

`node dist/retention.js` (or `pnpm retention`) runs the same pass once and then
exits. Use it for a manual cleanup, or set `RETENTION_ENABLED=false` and run it
from cron, a platform scheduler, or a Kubernetes `CronJob` instead.

| Table                           | Window  | Variable                       | Eligible rows                                  |
| ------------------------------- | ------- | ------------------------------ | ---------------------------------------------- |
| `usage.events`                  | 90 d    | `RETENTION_USAGE_DAYS`         | Every event older than the cutoff              |
| `notification.email_deliveries` | 30 d    | `RETENTION_DELIVERIES_DAYS`    | `SENT`, `DEAD`, or `SUPERSEDED` older than it  |
| `otp.verifications`             | 30 d    | `RETENTION_VERIFICATIONS_DAYS` | Terminal challenges (verified/expired/invalid) |
| `otp.idempotency_keys`          | expired | `IDEMPOTENCY_TTL_SECONDS`      | Keys past their replay window                  |

Each pass deletes at most `RETENTION_BATCH_SIZE` rows per table (default 1000)
and repeats until caught up, with a hard stop after 1,000 batches. Pending OTP
challenges are never deleted; deleting a terminal verification also removes
its outbox rows. Idempotency rows are removed only once their replay window has
closed. Adjust the windows to match your data-retention policy.

## Worker liveness and ops check

The worker writes `cauth:worker:heartbeat` to Redis every
`WORKER_HEARTBEAT_SECONDS` (default 10) with a TTL of three intervals. With
several worker replicas the key is shared; any live worker keeps it fresh.

`node dist/ops-check.js` (or `pnpm ops:check`) reads that key and the outbox
counts, prints a JSON snapshot, and exits non-zero when:

- the heartbeat is missing or older than `OPS_HEARTBEAT_STALE_SECONDS`
  (default 60), or
- a `PENDING` outbox row is older than `OPS_BACKLOG_WARN_SECONDS`
  (default 300).

`DEAD` outbox or delivery rows are reported as warnings but do not fail the
check, because they persist until retention and need a human decision. Run the
check on a schedule and alert on a non-zero exit; use the JSON for dashboards
if needed.

## Health checks

The API exposes two probes (the image listens on `8080` by default):

| Endpoint            | Use                                                           |
| ------------------- | ------------------------------------------------------------- |
| `GET /health/live`  | Liveness. No dependencies. Restart the process if this fails. |
| `GET /health/ready` | Readiness. PostgreSQL and Redis must answer, otherwise `503`. |

Recommended probe settings:

- Liveness: every 10 s, timeout 2 s, failure threshold 3.
- Readiness: every 5 s, timeout 3 s, failure threshold 2.

The worker exposes only metrics, not a health endpoint. Use process supervision
plus the scheduled ops check, which combines its heartbeat with the outbox
backlog. Also alert on repeated `delivery worker pass failed` log lines.

## Observability

Logs are JSON on stdout (Pino). Ship them to your platform's log store.

Useful fields:

- `reqId` / `requestId` — correlates a request with its error response
- `deliveryId`, `verificationId`, `provider`, `attempt` — email pipeline
- `err`, `context` — side-effect failures that did not fail the request

### Metrics

With `METRICS_ENABLED=true` (the default), the API serves Prometheus text
metrics at `/metrics` on `PORT`, and the worker serves its own registry at
`/metrics` on `WORKER_METRICS_PORT` (default `9464`). Scrape both targets.
Route labels use templates, never raw URLs or ids.

If `METRICS_TOKEN` is set, configure Prometheus to send it as a bearer token.
Without a token, keep both endpoints off the public internet.

```yaml
scrape_configs:
  - job_name: commander-auth-api
    static_configs:
      - targets: ["api:8080"]
  - job_name: commander-auth-worker
    static_configs:
      - targets: ["worker:9464"]
```

Minimum alerts:

1. Readiness failing for more than one minute.
2. Worker heartbeat older than 60 seconds:
   `time() - cauth_worker_heartbeat_timestamp_seconds > 60`.
3. Outbox backlog: pending rows older than five minutes (ops check), or a
   rising `cauth_email_deliveries_total{outcome="retry"}` rate.
4. `DEAD` outbox rows or a rising
   `rate(cauth_email_deliveries_total{outcome="dead"}[5m])`.
5. Server errors: `rate(cauth_http_errors_total{code="INTERNAL_ERROR"}[5m]) > 0`.
6. Latency above the SLO, for example
   `histogram_quantile(0.95, sum by (le) (rate(cauth_http_request_duration_seconds_bucket[5m]))) > 2`.

## Operational runbook

### Outbox is backing up

```sql
select status, count(*)
from otp.otp_outbox
group by status;

select id, verification_id, attempts, last_error, available_at
from otp.otp_outbox
where status in ('PENDING', 'CLAIMED')
order by available_at
limit 20;
```

- `PENDING` with a future `available_at` is normal backoff.
- `CLAIMED` older than `OUTBOX_LEASE_SECONDS` means a worker died; another
  worker will reclaim it.
- `DEAD` means the payload could not be handed off (usually an encryption-key
  mismatch or a persistent database failure). The code has almost certainly
  expired; the correct user-facing action is to request a new OTP, not to
  replay the row.

### Emails are marked `DEAD`

```sql
select id, verification_id, attempts, last_error, created_at
from notification.email_deliveries
where status = 'DEAD'
order by created_at desc
limit 20;
```

Check `last_error` first. Common causes: Resend domain not verified, Brevo
sender not verified, wrong API key, provider outage. Replaying an old code is
usually pointless because it has expired; fix the provider and let the next
request generate a fresh code.

### A tenant is suspended or a key is compromised

```sql
-- Suspend a tenant (clients module owns this table).
update clients.clients set status = 'SUSPENDED', updated_at = now()
where id = '<client-id>';
```

Suspend the tenant before revoking individual keys: the auth guard checks
tenant status on every request. Reissue keys with `pnpm create-api-key` and
remove the old rows from `app_auth.api_keys`.

### Secret rotation

| Secret               | Effect of rotation                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_KEY_PEPPER`     | Every stored key hash becomes invalid. Reissue all tenant keys. Bump `API_KEY_PEPPER_VERSION`.                                                 |
| `OTP_HMAC_SECRET`    | In-flight codes stop verifying. Wait at least `OTP_TTL_SECONDS` after the last pre-rotation code, then rotate. Bump `OTP_HMAC_SECRET_VERSION`. |
| `OTP_ENCRYPTION_KEY` | Undelivered outbox rows become undecryptable and are dead-lettered. Drain the outbox (or accept losing queued codes) before rotating.          |

There is no keyring/multi-key support yet. Plan rotations for low-traffic
windows and expect queued codes to be lost where noted.

### Migrating from the original scaffold

An early scaffold hardcoded a database password. Rotate that credential in the
provider console and remove it from any local notes or history. Commander Auth now uses
only `DATABASE_URL`.

The scaffold itself was never committed to this repository. A full history scan
(`git log --all -S'neon.tech'`, `-S'spring.datasource.password'`, and a search
over every commit for `jdbc:postgresql`) found no credential — only a stale
`jdbc:postgresql://localhost` line in the first `.env.example`, which was
replaced in `c6f266b`. Rotation is still required if the password was ever
active in Neon; deleting a file does not invalidate a credential.

## Security checklist

- [ ] TLS terminated at the load balancer; the API is never exposed over plain HTTP.
- [ ] PostgreSQL and Redis are private, not publicly reachable.
- [ ] Secrets come from a secret manager, not an image or repository.
- [ ] `OPENAPI_ENABLED=false` if documentation should not be public.
- [ ] `DASHBOARD_ENABLED=false` if the tenant console should not be public.
- [ ] `CORS_ALLOWED_ORIGINS` lists only trusted console origins; no bare `*`.
- [ ] `/metrics` restricted to the monitoring network or protected by `METRICS_TOKEN`.
- [ ] Database backups enabled and restore tested.
- [ ] Log retention and PII policy agreed (logs redact common PII fields but not every custom `metadata` value).
- [ ] Rate limits reviewed for the expected tenant traffic.
- [ ] Email sender verified: Resend domain, or Brevo sender (and domain when available).

## Known gaps

- Retention is batch deletes, not partitioning. At very high volume, move the
  three large tables to time-based partitions and drop partitions instead.
- The worker has no HTTP health endpoint; liveness is the Redis heartbeat, the
  metrics endpoint, and the scheduled ops check.
- Metrics are per process. With multiple API or worker replicas, aggregate in
  Prometheus; the endpoints do not share a registry.
- Email delivery is at-least-once in the narrow crash window between the
  provider call and the acknowledgement.
- OpenAPI generation is versioned with the build, not published as a separate
  artifact.
