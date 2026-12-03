# Split deployment: Vercel console + Botkeep API

This guide puts the tenant console on Vercel and the API on Botkeep. The two
hosts use different branches, and the API allows the console's origin through
CORS (cross-origin resource sharing — the browser rule that blocks one site from
calling another by default).

```
Browser
  │
  ├── https://<app>.vercel.app   static console (branch deploy/frontend)
  │        │
  │        └── fetch + Authorization: Bearer <key>
  │                 │
  └─────────────────▼
       https://<api>.botkeep.app  Fastify API (branch deploy/backend)
                 │
                 ├── PostgreSQL
                 └── Redis  ◄── delivery worker
```

## Branch layout

| Branch            | Root contents                   | Deployed to | Purpose                 |
| ----------------- | ------------------------------- | ----------- | ----------------------- |
| `master`          | Whole repository                | Nothing     | Source of truth         |
| `deploy/backend`  | Whole repository                | Botkeep     | API, worker, migrations |
| `deploy/frontend` | Contents of `public/dashboard/` | Vercel      | Static console only     |

`deploy/frontend` is generated with `git subtree split`. That makes
`public/dashboard/` the repository root, so Vercel finds `index.html` and
`vercel.json` without a monorepo setting. `deploy/backend` is a normal branch
that points at the same commit as `master`.

Do not commit to either deploy branch. Change `master`, then rebuild both
branches. This keeps one source of truth.

## 1. Push the repository to GitHub

If the repository has no remote yet, create an empty repository on GitHub, then:

```powershell
git remote add origin git@github.com:<owner>/<repo>.git
git push -u origin master
```

## 2. Create or refresh the deploy branches

First time:

```powershell
git checkout master
git branch -f deploy/backend master
git branch -D deploy/frontend 2>$null
git subtree split --prefix=public/dashboard -b deploy/frontend master
git push -u origin deploy/backend deploy/frontend
```

After a dashboard or backend change:

```powershell
git checkout master
git pull --ff-only
git branch -f deploy/backend master
git branch -D deploy/frontend 2>$null
git subtree split --prefix=public/dashboard -b deploy/frontend master
git push origin deploy/backend
git push --force-with-lease origin deploy/frontend
```

`deploy/frontend` is rebuilt from scratch, so it needs a force push. The lease
stops you from overwriting a branch someone else changed.

## 3. Vercel project

Import the GitHub repository and set:

| Setting           | Value             |
| ----------------- | ----------------- |
| Framework         | Other             |
| Production branch | `deploy/frontend` |
| Root directory    | `/`               |
| Build command     | `node build.mjs`  |
| Output directory  | `dist`            |

Add the environment variable:

```
CAUTH_API_BASE_URL=https://<api-host>
```

Use the real API origin, no trailing slash, for example
`https://commander-auth-api.botkeep.app`. `build.mjs` writes this value into
`dist/config.js`. If the variable is empty, the console calls its own origin,
which is correct only when the API serves `/dashboard`.

The build copies `index.html`, `app.css`, and `app.js` into `dist/`. The console
stays unbundled: no framework, no CDN, no external font.

`vercel.json` sets a strict Content-Security-Policy. `connect-src` currently
allows any HTTPS host because the API domain is not known at build time. After
the API domain is fixed, change that line to the exact origin:

```
connect-src 'self' https://commander-auth-api.botkeep.app
```

Add the Vercel production origin to the backend's `CORS_ALLOWED_ORIGINS`:

```
CORS_ALLOWED_ORIGINS=https://<app>.vercel.app
```

If preview deployments must call the API too, either add each preview origin or
add `https://*.vercel.app`. The wildcard trusts every Vercel-hosted site, so use
it only when previews are worth that wider trust.

## 4. Botkeep project

Create a Node.js application from the same GitHub repository.

| Setting       | Value                                |
| ------------- | ------------------------------------ |
| Branch        | `deploy/backend`                     |
| Project root  | `/`                                  |
| Runtime       | Node.js 22.9 or newer (24 preferred) |
| Start command | see below                            |

Botkeep assigns the HTTP port as `SERVER_PORT` and expects the process to listen
on `0.0.0.0`. The app already falls back to `SERVER_PORT` when `PORT` is unset,
and `HOST=0.0.0.0` is the default.

### Start command

Botkeep's public documentation describes npm. This repository uses pnpm and has
no `package-lock.json`, so the npm command installs from `package.json`:

**API:**

```bash
npm install --include=dev && npm run build && node dist/migrate.js && node dist/server.js
```

**Worker:**

```bash
npm install --include=dev && npm run build && node dist/worker.js
```

`--include=dev` is required because `typescript` is a dev dependency. The
migration command is safe on every boot: Drizzle records applied migrations and
skips them. If the platform supports pnpm directly, this is the equivalent:

```bash
corepack enable && corepack prepare pnpm@12.23.0 --activate && pnpm install --frozen-lockfile && pnpm build && node dist/migrate.js && node dist/server.js
```

Builds run on every restart, which is slow. If Botkeep offers a separate build
step, run the install and build there and keep only `node dist/server.js` as the
start command. Do not run the build with production-only dependencies.

### API environment

```bash
NODE_ENV=production
HOST=0.0.0.0
DASHBOARD_ENABLED=false
OPENAPI_ENABLED=true
CORS_ALLOWED_ORIGINS=https://<app>.vercel.app

DATABASE_URL=postgres://...
REDIS_URL=redis://...

API_KEY_PEPPER=<32+ random characters>
OTP_HMAC_SECRET=<32+ random characters>
OTP_ENCRYPTION_KEY=<64 hex characters>

# Email: pick one provider.
EMAIL_PROVIDER=resend
EMAIL_FROM=no-reply@<your-verified-domain>
EMAIL_FROM_NAME=Commander Auth
RESEND_API_KEY=<resend key>

# No domain yet? Brevo verifies a single sender instead:
# EMAIL_PROVIDER=brevo
# BREVO_API_KEY=xkeysib-...
# EMAIL_FROM=<your-verified-sender>
# EMAIL_FROM_NAME=Commander Auth

METRICS_ENABLED=false
```

`DASHBOARD_ENABLED=false` is deliberate. The Vercel console is the only console;
the API-served copy cannot call a different origin because its CSP is
`connect-src 'self'`.

For Supabase, use the shared pooler in session mode and the default `postgres`
database. Supabase reserves the `auth` schema, so the app's API-key tables use
`app_auth`. See
[deployment.md](deployment.md#required) for the exact connection string.

Generate the three secrets locally, never in a chat or a commit:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### Worker environment

Use the same values, with `METRICS_ENABLED=false` unless the worker metrics port
is reachable. The worker needs `DATABASE_URL`, `REDIS_URL`, the OTP secrets, and
the email settings. It does not need `CORS_ALLOWED_ORIGINS`.

The worker also deletes old rows by itself: one pass 5 minutes after start, then
every 24 hours. Verifications and email deliveries older than 30 days, and usage
events older than 90 days, are removed. You do not need a Botkeep cron job. To
watch it, look for `scheduled retention complete` in the worker logs. Set
`RETENTION_ENABLED=false` only if you run `node dist/retention.js` from your own
scheduler instead.

### Resource limits — read this before choosing a plan

Botkeep's free plan currently provides **one workload slot**. A complete
deployment needs four workloads:

1. API
2. delivery worker
3. PostgreSQL
4. Redis

Botkeep-hosted databases each consume a slot. The free plan cannot run all four.
Your options:

- **Paid Botkeep plan** with at least four slots.
- **External managed data**: Neon (PostgreSQL) and Upstash (Redis), leaving two
  slots for the API and worker.
- **One slot** only if the API and worker run in one process. This repository
  does not ship a combined entry point; do not pretend one process is running
  the worker when it is not.

**This deployment** uses a paid Botkeep plan with four slots: the API, the
delivery worker, PostgreSQL, and Redis all run on Botkeep. No combined entry
point is needed.

Running only the API is not a working OTP service: verifications are created and
emails stay in the outbox until the worker runs.

## 5. Verify CORS

Ask the API for a preflight (the browser's permission check) from the Vercel
origin:

```powershell
curl.exe -i -X OPTIONS "https://<api-host>/v1/otp/generate" `
  -H "Origin: https://<app>.vercel.app" `
  -H "Access-Control-Request-Method: POST" `
  -H "Access-Control-Request-Headers: authorization,content-type,idempotency-key"
```

Expect `204 No Content` and these headers:

```
access-control-allow-origin: https://<app>.vercel.app
access-control-allow-methods: GET,POST,PATCH,DELETE,OPTIONS
access-control-allow-headers: authorization,content-type,idempotency-key,x-api-key
access-control-max-age: 600
```

Then open the Vercel URL, sign in with an API key, and confirm the overview
loads. A browser error that mentions CORS means the origin did not match; the
server will not send the header for an unlisted origin.

## 6. Troubleshooting

| Symptom                           | Cause and fix                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| CORS error in the browser         | Origin mismatch. Compare scheme, host, and port exactly. Restart after env changes.  |
| Preflight returns 404             | CORS plugin not registered, or a proxy strips `Origin` / `Access-Control-Request-*`. |
| Console calls the Vercel domain   | `CAUTH_API_BASE_URL` was empty at build time. Set it and redeploy without cache.     |
| `401` after sign-in               | Key lacks a scope such as `usage:read` or `keys:manage`.                             |
| API starts then exits             | Missing required env, or Postgres/Redis unreachable. Check the Botkeep console.      |
| `500` / `503` on every route      | Migrations not applied, or a dependency is down. Run `node dist/migrate.js`.         |
| Emails never arrive               | Worker not running, sender not verified, or provider key invalid.                    |
| `ERR_REQUIRE_ESM` or syntax error | Node older than 22.9. Raise the runtime version.                                     |
| Build fails on `tsc`              | Install ran without dev dependencies. Add `--include=dev`.                           |

## 7. Security notes

- Never use a bare `*` CORS origin. The API accepts bearer keys, and an explicit
  allowlist keeps unknown sites out of the browser trust boundary.
- Use the exact Vercel production origin. Add the `*.vercel.app` wildcard only
  when preview deployments must work.
- The API key stays in `sessionStorage` and is sent only in the `Authorization`
  header. There are no cookies, so `credentials` stays off.
- Serve both hosts over HTTPS. A bearer key on plain HTTP is a leaked key.
- Keep `DASHBOARD_ENABLED=false` on the API when the console is on Vercel.
- Rotate `API_KEY_PEPPER`, `OTP_HMAC_SECRET`, and `OTP_ENCRYPTION_KEY` only with
  the documented version bump; see [Deployment](deployment.md#secret-rotation).
