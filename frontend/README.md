# Commander Auth frontend

Marketing site, tenant console, and user guide for Commander Auth, plus the
Node server that serves them and proxies API calls.

This package is one half of the Commander Auth repository. The API and delivery
worker live in [`../backend`](../backend). See the [root README](../README.md)
for the branch model and the full three-terminal local setup.

## Stack

| Concern       | Choice                                                |
| ------------- | ----------------------------------------------------- |
| UI            | React 19 + TypeScript                                 |
| Build         | Vite 6 multi-page build                               |
| Routing       | React Router 7 (site), hash routes (console)          |
| Markdown      | react-markdown + remark-gfm (user guide)              |
| Proxy server  | Fastify 5 + `@fastify/static` + `@fastify/http-proxy` |
| Tests         | Vitest + jsdom                                        |
| Lint / format | Biome                                                 |

Node.js 22.9 or newer is required. The pinned version is in `.nvmrc`.

## Pages

| URL                | Page                                                 |
| ------------------ | ---------------------------------------------------- |
| `/`                | Marketing landing page                               |
| `/login`           | Sign-in                                              |
| `/signup`          | Self-serve account creation                          |
| `/dashboard/`      | Tenant console                                       |
| `/dashboard/guide` | User guide rendered from `src/content/user-guide.md` |
| `/docs`            | Proxied Swagger UI from the backend                  |
| `/healthz`         | Frontend process health                              |

The site uses real page loads between `/`, `/login`, and `/signup`. The console
keeps the legacy hash URLs such as `/dashboard/#/verifications`, so existing
bookmarks still work.

## Local development

Start the backend API first. It must listen on `http://localhost:8080`, or set
`BACKEND_URL` to wherever it runs.

```powershell
pnpm install
pnpm dev
```

Vite serves the app at http://localhost:5173 and proxies `/v1` and `/docs` to
`http://localhost:8080`.

The backend sees the browser as the Vite origin. Add that origin to the backend
`.env` so cookie-authenticated writes are accepted:

```dotenv
TRUSTED_ORIGINS=http://localhost:5173
```

Restart the API after changing it. If you skip this, sign-in may succeed but the
first write returns `403 INVALID_ORIGIN`.

## Commands

```powershell
pnpm dev        # Vite dev server with API proxy
pnpm build      # browser build (dist/) and proxy build (dist-server/)
pnpm start      # run the built proxy server
pnpm typecheck  # all TypeScript projects
pnpm lint       # biome check
pnpm format     # biome check --write
pnpm test       # Vitest
```

`pnpm start` needs both `pnpm build` output folders. The server reads real
environment variables; it does not load `.env` by itself. Either export them in
the shell or pass a file:

```powershell
$env:BACKEND_URL = 'http://127.0.0.1:8080'
$env:PORT = '3000'
pnpm start

# or:
node --env-file=.env dist-server/index.js
```

## Environment

| Variable      | Required      | Purpose                                                   |
| ------------- | ------------- | --------------------------------------------------------- |
| `BACKEND_URL` | In production | API origin only, for example `https://api.example.com`    |
| `HOST`        | No            | Bind address; default `0.0.0.0`                           |
| `PORT`        | No            | Listen port; default `8080`, example uses `3000`          |
| `SERVER_PORT` | No            | Fallback when `PORT` is unset (platforms such as Botkeep) |
| `LOG_LEVEL`   | No            | Pino level; default `info`                                |

`BACKEND_URL` must be a plain origin. Paths, query strings, and embedded
credentials are rejected at startup. The Vite dev server reads `BACKEND_URL`
from the shell and defaults to `http://localhost:8080`.

For production, set `BACKEND_URL` to the API workload's URL, `NODE_ENV` to
`production`, and let the platform supply the port. See
[Botkeep deployment](../backend/docs/deployment-botkeep.md).

## Architecture

```
server/             Fastify proxy and static server
  config.ts         BACKEND_URL / HOST / PORT / LOG_LEVEL validation
  routes.ts         page routes, static assets, /healthz, /v1 and /docs proxy
  security.ts       CSP and security headers
src/
  site/             landing, login, signup, site chrome
  console/          console shell, auth, views, chart, styles
  guide/            markdown guide renderer
  shared/           API client, icons, brand mark, formatting, clipboard
  content/          user-guide.md (the guide source)
dashboard/          Vite HTML entries for the console and guide
index.html          Vite HTML entry for the site
```

The build has three HTML inputs: site, console, and guide. Hashed assets are
served from `/assets/`. The proxy forwards only `/v1` and `/docs`; every other
path is a page route or a `404` that renders the landing shell.

The browser talks to the frontend origin for everything. The proxy adds
`X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto` for the backend,
so the backend needs `TRUST_PROXY` set to the correct hop count. Upstream `3xx`
`Location` headers are passed through unchanged.

The console supports two sign-in modes:

- Email and password, which creates the httpOnly `cauth_session` cookie.
- An API key kept in `sessionStorage` for that tab.

No API key is compiled into the bundle.

## Tests

Vitest covers the API client, server config, page and proxy routes, the console
smoke flow, and the guide copy button. `pnpm test` starts no external services.

The build is a parity port of the old static pages. Screenshot comparisons are
local-only and live under the gitignored `.parity/` folder.
