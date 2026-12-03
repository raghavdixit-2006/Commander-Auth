# Deploy on Botkeep

This guide covers the three-workload Botkeep setup for Commander Auth. It
replaces the old split-deployment note. Vercel is no longer used.

> **Unverified platform facts:** Botkeep's pnpm/Corepack support and the number
> of workloads allowed on the free plan were not confirmed while this guide was
> written. The commands below treat pnpm as the primary path because the
> repository commits pnpm lockfiles, and give an npm fallback. Check both facts
> before you start.

## What you deploy

| Workload   | Package    | Process                     | Public?                         |
| ---------- | ---------- | --------------------------- | ------------------------------- |
| `frontend` | `frontend` | `node dist-server/index.js` | Yes — people open this URL      |
| `api`      | `backend`  | `node dist/server.js`       | Yes — integrators call this URL |
| `worker`   | `backend`  | `node dist/worker.js`       | No                              |

PostgreSQL and Redis are external managed services. They are not workloads in
this repository.

The frontend proxies only `/v1` and `/docs` for browsers. Third-party
integrators call the **API** URL directly from their own servers. Browsers use
the **frontend** URL for the site, console, and guide.

## Workload slots

This setup needs **three always-on workloads**. Botkeep's free plan has been
observed with a single workload slot. If your plan allows fewer than three, stop
and decide before deploying. Do not:

- run the API and worker in one process,
- put the worker behind the frontend,
- or drop the worker and hope emails send themselves.

Without a worker, verifications are created and emails stay in the outbox.

## Pointing Botkeep at the code

You have two equivalent options. Pick one and use it for all three workloads.

### Option A — package branches, project root `/`

Use the generated `backend` and `frontend` branches. Each branch root is the
package root, so the project root is `/`.

| Workload   | Branch     | Project root |
| ---------- | ---------- | ------------ |
| `api`      | `backend`  | `/`          |
| `worker`   | `backend`  | `/`          |
| `frontend` | `frontend` | `/`          |

These branches are built from `master` by `scripts/sync-branches.ps1` or the CI
workflow. Do not commit to them. Wait for the sync workflow to finish after a
push to `master`, or run the script and push it yourself.

### Option B — `master`, package folder as project root

Use `master` and set the project root to the package folder.

| Workload   | Branch   | Project root |
| ---------- | -------- | ------------ |
| `api`      | `master` | `backend/`   |
| `worker`   | `master` | `backend/`   |
| `frontend` | `master` | `frontend/`  |

This avoids waiting for a branch sync, but each workload still builds only its
own package.

Leave `deploy/backend` and `deploy/frontend` alone. They are not part of this
setup.

## Node version

Botkeep documents Node 22.x. Use the newest 22.x it offers, and never older
than **22.9**. The frontend build uses Vite 6 and TypeScript; an older Node
fails with an engine or missing-API error. Node 24 works too if the platform
offers it.

The backend container image uses Node 24. The frontend has no image in this
repository; Botkeep builds it from source.

## Build and start commands

Use the same install and build for the API and worker. Only the start command
differs.

### pnpm (primary)

```bash
corepack enable
corepack prepare pnpm@12.23.0 --activate
pnpm install --frozen-lockfile --prod=false
pnpm build
```

`--prod=false` keeps devDependencies, which the TypeScript and Vite builds
need. If the platform sets `NODE_ENV=production` before install, pnpm would
otherwise skip them. The `packageManager` field pins pnpm 12.23.0. Corepack
downloads it if the platform does not already have it.

Start commands:

| Workload   | Start command               |
| ---------- | --------------------------- |
| `api`      | `node dist/server.js`       |
| `worker`   | `node dist/worker.js`       |
| `frontend` | `node dist-server/index.js` |

### npm (fallback)

There is no `package-lock.json`, so `npm ci` cannot run. Use `npm install`.
Resolve versions may drift from the pnpm lockfile, so this is a fallback, not
the preferred path.

```bash
npm install --include=dev
npm run build
```

The `--include=dev` flag matters. The build needs TypeScript and Vite, which are
devDependencies. If the platform sets `NODE_ENV=production` before install, a
plain `npm install` skips them and the build fails with `tsc: not found`. The
same rule applies to pnpm: do not set `NODE_ENV=production` before the build, or
pass the equivalent flag that keeps devDependencies.

Start commands are the same as the pnpm table.

### Migrations

Run migrations once before the first API and worker start, and after every
schema change:

```bash
node dist/migrate.js
```

`dist/migrate.js` is part of the backend build. Run it from the backend package
root so it can find the `drizzle/` folder, with `DATABASE_URL` set. It reads no
other configuration. Run it in a one-off shell or job. If Botkeep has no one-off
job feature, set the API start command to `node dist/migrate.js` for one deploy,
let it exit, then restore `node dist/server.js`. Do not run migrations from the
worker start command: every worker restart would repeat them.

## Environment

Set only the variables each workload needs. Names are below; defaults and
descriptions are in [Deployment](deployment.md#configuration).

### API workload

| Variable                            | Value / note                                              |
| ----------------------------------- | --------------------------------------------------------- |
| `NODE_ENV`                          | `production`                                              |
| `HOST`                              | `0.0.0.0`, or what Botkeep requires                       |
| `PORT` / `SERVER_PORT`              | Use the port Botkeep injects; `SERVER_PORT` is a fallback |
| `DATABASE_URL`                      | Managed PostgreSQL connection string                      |
| `REDIS_URL`                         | Managed Redis connection string                           |
| `API_KEY_PEPPER`                    | At least 32 characters                                    |
| `API_KEY_PEPPER_VERSION`            | `1`, or the current rotation version                      |
| `OTP_HMAC_SECRET`                   | 32-byte secret, hex or base64 as generated                |
| `OTP_HMAC_SECRET_VERSION`           | `1`, or the current rotation version                      |
| `OTP_ENCRYPTION_KEY`                | 32-byte AES key                                           |
| `EMAIL_PROVIDER`                    | `resend` or `brevo`                                       |
| `EMAIL_FROM`, `EMAIL_FROM_NAME`     | Verified sender address and display name                  |
| `RESEND_API_KEY` or `BREVO_API_KEY` | The provider you chose                                    |
| `SESSION_COOKIE_SECURE`             | `true`; requires HTTPS                                    |
| `TRUSTED_ORIGINS`                   | The frontend's exact public origin                        |
| `TRUST_PROXY`                       | Proxies between the client and the API; start at `1`      |
| `CORS_ALLOWED_ORIGINS`              | Leave unset                                               |
| `OPENAPI_ENABLED`                   | `true`, or `false` for a private API                      |
| `METRICS_ENABLED`, `METRICS_TOKEN`  | Optional Prometheus scrape                                |

`TRUSTED_ORIGINS` is an exact origin, with no wildcard, path, or trailing slash:

```dotenv
TRUSTED_ORIGINS=https://app.example.com
```

The frontend proxy is one hop. If Botkeep's own edge also appends to
`X-Forwarded-For`, count it too. To find the right number, compare the client IP
in the API log with the real client. If every request shows the frontend or edge
address, increase the count by one. Stop at the smallest value that yields the
real client.

Do not set `TRUST_PROXY=true`. Fastify rejects it because trusting every
upstream lets a client spoof `X-Forwarded-For` and dodge per-IP rate limits.

### Worker workload

| Variable                                                  | Value / note                        |
| --------------------------------------------------------- | ----------------------------------- |
| `NODE_ENV`                                                | `production`                        |
| `DATABASE_URL`                                            | Same database as the API            |
| `REDIS_URL`                                               | Same Redis as the API               |
| `API_KEY_PEPPER`, `API_KEY_PEPPER_VERSION`                | Same values as the API              |
| `OTP_HMAC_SECRET`, `OTP_HMAC_SECRET_VERSION`              | Same values as the API              |
| `OTP_ENCRYPTION_KEY`                                      | Same value as the API               |
| `EMAIL_PROVIDER`                                          | Same provider as the API            |
| `EMAIL_FROM`, `EMAIL_FROM_NAME`                           | Same sender as the API              |
| `RESEND_API_KEY` or `BREVO_API_KEY`                       | Same provider key as the API        |
| `WORKER_POLL_INTERVAL_MS`, `WORKER_BATCH_SIZE`            | Optional tuning                     |
| `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_LEASE_SECONDS`             | Optional tuning                     |
| `EMAIL_LEASE_SECONDS`, `EMAIL_MAX_ATTEMPTS`               | Optional tuning                     |
| `WORKER_HEARTBEAT_SECONDS`                                | Optional                            |
| `METRICS_ENABLED`, `METRICS_TOKEN`, `WORKER_METRICS_PORT` | Optional Prometheus scrape          |
| `RETENTION_*`                                             | Optional; the worker runs retention |

The worker loads the same config schema as the API, so provide the secret
variables even though it does not serve HTTP.

### Frontend workload

| Variable               | Value / note                                           |
| ---------------------- | ------------------------------------------------------ |
| `NODE_ENV`             | `production`                                           |
| `BACKEND_URL`          | API origin only, for example `https://api.example.com` |
| `HOST`                 | `0.0.0.0`, or what Botkeep requires                    |
| `PORT` / `SERVER_PORT` | Use the port Botkeep injects                           |
| `LOG_LEVEL`            | `info`                                                 |

`BACKEND_URL` must not contain a path, query, or credentials. The frontend does
not need database, Redis, or email variables.

## Deploy order

1. Create the managed PostgreSQL and Redis instances.
2. Deploy a one-off backend build and run `node dist/migrate.js`.
3. Deploy the **API** workload. Wait for `/health/live` and `/health/ready`.
4. Deploy the **worker** workload. Check its logs for a heartbeat.
5. Deploy the **frontend** workload with `BACKEND_URL` pointing at the API.
6. Run the verification steps below.

The API and worker can run while the frontend is down; only the site and console
are unavailable. Deploy the frontend last so the first visitor sees a working
API.

## Verify

Replace the hostnames with your own.

```bash
# 1. Frontend process is alive.
curl -fsS https://app.example.com/healthz
# {"status":"ok"}

# 2. The proxy reaches the API. No key means a problem+json 401.
curl -i https://app.example.com/v1/clients/me
# HTTP/2 401
# content-type: application/problem+json

# 3. API docs are proxied.
curl -s -o /dev/null -w "%{http_code}\n" https://app.example.com/docs
# 200

# 4. If the API is reachable directly, check its probes.
curl -fsS https://api.example.com/health/live
curl -fsS https://api.example.com/health/ready
```

Then exercise the browser flow through the **frontend** origin:

1. Open `https://app.example.com/signup` and create an account.
2. Confirm the browser stores the `cauth_session` cookie.
3. Create a project and an API key.
4. Reload the console. The session must survive the reload.
5. Sign out and sign in again at `/login`.

If step 1 or 3 returns `403 INVALID_ORIGIN`, `TRUSTED_ORIGINS` does not match
the frontend origin exactly.

To prove the CSRF check rejects a foreign origin, sign in with curl so it stores
the session cookie, then send an authenticated write with a foreign `Origin`:

```bash
# Use the same account you created through the browser.
curl -i -c cookies.txt -X POST https://app.example.com/v1/console/auth/login \
  -H "Origin: https://app.example.com" \
  -H "Content-Type: application/json" \
  --data '{"email":"you@example.com","password":"your-password"}'

curl -i -b cookies.txt -X PATCH https://app.example.com/v1/clients/me \
  -H "Origin: https://evil.example" \
  -H "Content-Type: application/json" \
  --data '{"displayName":"CSRF test"}'
# 403 INVALID_ORIGIN
```

Delete `cookies.txt` when you are done. A browser never sends a foreign `Origin`
for its own page; this test simulates a hostile page trying to reuse a session.

To prove rate limits use the real client IP, watch the API logs while two
different clients send requests. `remoteAddress` must be the client, not the
Botkeep proxy. If every request shows the proxy address, `TRUST_PROXY` is wrong.

## Troubleshooting

| Symptom                                            | Likely cause                                    | Fix                                                                   |
| -------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------- |
| `403 INVALID_ORIGIN` on sign-in or a console write | `TRUSTED_ORIGINS` missing or not exact          | Set it to the frontend origin with no trailing slash; restart the API |
| Every user hits the same per-IP rate limit         | `TRUST_PROXY` unset or wrong hop count          | Set the hop count, normally `1`; confirm in the logs                  |
| Sign-in succeeds, then the session disappears      | `SESSION_COOKIE_SECURE=true` over plain HTTP    | Serve the frontend over HTTPS, or set it to `false` for local HTTP    |
| Frontend returns `500` for `/v1` or `/docs`        | `BACKEND_URL` wrong, unreachable, or has a path | Use the API origin only; check the API workload health                |
| Frontend build fails with an engine error          | Node older than 22.9                            | Set Node 24, or at least 22.9                                         |
| Build fails with `tsc: not found`                  | devDependencies were skipped                    | Install with dev dependencies before `pnpm build` / `npm run build`   |
| Emails stay `PENDING`                              | Worker not running, or wrong DB/Redis           | Start the worker; compare `DATABASE_URL` and `REDIS_URL`              |
| `/docs` returns `404`                              | `OPENAPI_ENABLED=false`                         | Set it to `true`, or accept a private API                             |
| First request after idle returns `502`             | API cold start or crashed                       | Check `/health/live` and the API logs                                 |

## Notes

- Do not commit to `backend` or `frontend`. They are generated from `master`.
- The branch sync workflow needs repository permission to write contents:
  **Settings → Actions → General → Workflow permissions → Read and write**.
- The API must be reachable by your integrators over HTTPS. The worker must not
  be public.
- The frontend must be reachable over HTTPS in production. The session cookie
  is `Secure` and the console sends credentials.
