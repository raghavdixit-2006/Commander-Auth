# Commander Auth

Multi-tenant email OTP-as-a-Service. A tenant's server asks Commander Auth to
send a six-digit code to one of its users, then asks Commander Auth to check the
code. The code never comes back in an API response.

This repository holds two independent packages plus the tooling that keeps them
in sync:

| Path       | What it is                                                             |
| ---------- | ---------------------------------------------------------------------- |
| `backend/` | REST API, delivery worker, migrations, retention and ops jobs          |
| `frontend/` | Marketing site, tenant console, user guide, and a small proxy server  |
| `scripts/` | Branch sync scripts for the generated package branches                 |
| `.github/` | Per-package CI and the master → package branch sync workflow           |

Each package has its own `package.json`, lockfile, TypeScript config, Biome
config, and tests. There is no root package and no pnpm workspace. Build and
deploy the packages separately.

## Where each URL goes

- Third-party servers call the **backend** public URL for `/v1` API requests.
- Browsers open the **frontend** URL for the site, console, and guide.
- The frontend server proxies only `/v1` and `/docs` to the backend. The browser
  never calls the API origin directly.
- Set the backend's `TRUSTED_ORIGINS` to the frontend's exact public origin.
  Leave `CORS_ALLOWED_ORIGINS` unset for this normal split.

The backend does not serve the site or console. Unknown backend paths return a
problem+json `404`.

## Branches

`master` is the only source of truth. Do all work there.

The `backend` and `frontend` branches are generated. They exist so a host such
as Botkeep can build one package from a branch whose root is that package. They
come from `master` through `git subtree split`:

```powershell
./scripts/sync-branches.ps1          # update the local backend and frontend branches
./scripts/sync-branches.ps1 -Push    # also push them to origin
```

The bash twin is `scripts/sync-branches.sh`. CI runs it on every push to
`master` that touches either package.

Never commit to `backend` or `frontend` directly. The next sync would drop the
commit. Neither script force-pushes: if a split is not a fast-forward of the
remote branch, it stops and prints the manual `--force-with-lease` command.
Replacing a published branch is a human decision.

## Local development

You need:

- Node.js 22.9 or newer. Node 24 LTS is recommended.
- pnpm 12 through Corepack: run `corepack enable` once.
- Docker Desktop for PostgreSQL, Redis, and Mailpit.

Run three terminals.

1. **Backend API**

   ```powershell
   cd backend
   pnpm install
   docker compose up -d
   Copy-Item .env.example .env
   # Fill in the secret values named in .env.example.
   pnpm dev
   ```

2. **Backend worker**

   ```powershell
   cd backend
   pnpm worker
   ```

3. **Frontend**

   ```powershell
   cd frontend
   pnpm install
   pnpm dev
   ```

Open http://localhost:5173. Vite serves the site, console, and guide, and
proxies `/v1` and `/docs` to the backend at `http://localhost:8080`.

The browser origin is `http://localhost:5173`, but the API sees requests coming
through the Vite proxy. Add that exact origin to the backend `.env` so
cookie-authenticated writes pass the CSRF check:

```dotenv
TRUSTED_ORIGINS=http://localhost:5173
```

Restart the API after changing it.

| Service        | Address                            |
| -------------- | ---------------------------------- |
| Frontend dev   | http://localhost:5173              |
| API            | http://localhost:8080              |
| API docs       | http://localhost:8080/docs         |
| API metrics    | http://localhost:8080/metrics      |
| Worker metrics | http://localhost:9464/metrics      |
| Mailpit UI     | http://localhost:8025              |
| PostgreSQL     | localhost:5433 (`cauth` / `cauth`) |
| Redis          | localhost:6379                     |

## Package docs

- [Backend](backend/README.md) — API and worker commands, modules, environment.
- [Frontend](frontend/README.md) — site, console, guide, proxy, environment.
- [Backend deployment](backend/docs/deployment.md) — configuration, migrations,
  email providers, health checks, runbook.
- [Botkeep deployment](backend/docs/deployment-botkeep.md) — three workloads,
  build and start commands, environment, verification, troubleshooting.
- [Integration recipes](backend/docs/integration.md) — Express, Next.js, and
  FastAPI examples.
- [Architecture](backend/docs/architecture.md) — modules, data ownership, OTP
  lifecycle, delivery pipeline.

## Checks

Run these in each package before you push:

```powershell
cd backend
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

```powershell
cd frontend
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Integration tests need Docker:

```powershell
cd backend
pnpm test:integration
```

## Deployment

Deploy the two packages as three workloads: frontend, API, and worker. The
databases stay external. See
[Botkeep deployment](backend/docs/deployment-botkeep.md) for the full sequence.

Do not merge the API and worker into one process. They fail and scale
differently, and the worker must keep draining the outbox even when the API is
busy.
