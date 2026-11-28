# Tenant console (static)

This folder is the source for the Vercel project. On the `deploy/frontend`
branch it becomes the repository root.

## Vercel project settings

| Setting           | Value             |
| ----------------- | ----------------- |
| Framework         | Other             |
| Production branch | `deploy/frontend` |
| Root directory    | `/`               |
| Build command     | `node build.mjs`  |
| Output directory  | `dist`            |

Set the environment variable `OTPAAS_API_BASE_URL` to the backend origin, for
example `https://otpaas-api.botkeep.app` (no trailing slash). The build writes
that value into `config.js`; the committed default is empty, which means same
origin and is used when the API serves `/dashboard`.

Then add the Vercel origin to the backend's `CORS_ALLOWED_ORIGINS`. Use the
exact production origin. Add `https://*.vercel.app` only if preview deployments
must also reach the API.

`vercel.json` allows `connect-src https:` so any HTTPS backend works before the
domain is fixed. Tighten it to the exact API origin once you know it.
