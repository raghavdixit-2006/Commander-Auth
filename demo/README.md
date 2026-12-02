# Commander Auth demo app

A tiny browser demo for the local API. It sends a real OTP request, lets you
read the code in Mailpit, and verifies it. The API key stays on the demo server
and is never sent to the browser.

## Before you start

1. The API is running: `pnpm dev`
2. The worker is running: `pnpm worker`
3. You have an API key for the demo client:

   ```powershell
   pnpm create-api-key -- --email admin@acme.test --label "demo app"
   ```

## Run it

Put the key in `.env` (gitignored):

```
CAUTH_API_KEY=cauth_live_...
```

Or set it for this terminal only:

```powershell
$env:CAUTH_API_KEY = "cauth_live_..."
```

Then:

```powershell
pnpm demo
```

Open http://localhost:3000.

## What it does

1. You enter an email address.
2. The demo server calls `POST /v1/otp/generate` with the API key.
3. The worker sends the code to Mailpit at http://localhost:8025.
4. You paste the code into the page.
5. The demo server calls `POST /v1/otp/verify` and shows the result.

Any email address works locally. Mailpit catches all mail; nothing reaches a
real inbox.

## Troubleshooting

- **"CAUTH_API_KEY is missing"** — create a key and put it in `.env`, then
  restart `pnpm demo`.
- **"Cannot reach the OTP API"** — `pnpm dev` is not running, or the API is on a
  different port. Set `CAUTH_API_URL` if needed.
- **No email in Mailpit** — `pnpm worker` is not running.
- **429 RATE_LIMITED** — the demo hit the per-email or per-client limit. Wait, or
  use a different email address.
