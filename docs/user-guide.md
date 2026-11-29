# OTPaaS user guide

This guide takes you from an empty screen to a working email OTP flow. It has
two parts:

- **Part A — the console.** Click through usage, verifications, deliveries, keys,
  and branding.
- **Part B — the API.** Send and check codes from your own application.

You do not need both. If you only use the console, stop after Part A.

## What OTPaaS does

Your application asks OTPaaS to send a six-digit code to a user's email address.
OTPaaS creates the code, emails it, and checks the code when the user types it
back.

Three rules matter from the start:

1. **The API never returns the code.** It only goes to the email address.
2. **A code expires.** The default lifetime is 5 minutes.
3. **A code can be guessed a limited number of times.** The default is 5 tries.

## Words used in this guide

| Word            | Meaning                                                                           |
| --------------- | --------------------------------------------------------------------------------- |
| Tenant / client | Your company's account. Every key and every record belongs to one tenant.         |
| API key         | The secret your code sends to prove which tenant it is.                           |
| Verification    | One "send this code and check it" job. It has an id and a status.                 |
| Delivery        | One attempt to email a code. A verification can have more than one after resends. |
| Scope           | A permission carried by an API key, such as `otp:write`.                          |
| Console         | The web dashboard served at `/dashboard/`.                                        |

## Quick start

1. Get an API key (Step A1).
2. Open the console and sign in with the key (Step A2).
3. Call `POST /v1/otp/generate` with a user's email (Step B1).
4. Read the six-digit code from that inbox.
5. Call `POST /v1/otp/verify` with the verification id and the code (Step B2).

---

## Part A — the console

### Step A1. Get an API key

A key is **created**, never looked up. The full value is shown once and only a
hash is stored.

Ask the person who runs your server to run:

```powershell
pnpm create-api-key -- --email admin@acme.test --label "console"
```

Options:

| Option          | Meaning                                     | Default    |
| --------------- | ------------------------------------------- | ---------- |
| `--email`       | The tenant that owns the key. Required.     | —          |
| `--label`       | A name you will recognise later.            | none       |
| `--scopes`      | Comma-separated permissions.                | all scopes |
| `--environment` | `live` or `test`.                           | `live`     |
| `--expires`     | ISO date after which the key stops working. | never      |

The key needs a tenant that already exists. `pnpm seed` creates only
`admin@acme.test`. To add another tenant, run:

```powershell
pnpm create-client -- --email you@company.com --company "Your Company"
```

Options:

| Option           | Meaning                                     | Default      |
| ---------------- | ------------------------------------------- | ------------ |
| `--email`        | Login email for the tenant. Required.       | —            |
| `--company`      | Company name shown to the tenant.           | —            |
| `--display-name` | Name used in OTP emails.                    | company name |
| `--brand-color`  | Email accent colour, for example `#2563EB`. | none         |

Then create a key for that email with `pnpm create-api-key`.

The key looks like this:

```
otpaas_live_c7d176b13cd9f4e3_bf69b56afa5eaf30…
```

Copy it somewhere safe. You cannot see it again.

### Step A2. Sign in

1. Open the console:
   - Self-hosted: `http://127.0.0.1:8080/dashboard/`
   - Hosted: your Vercel URL.
2. Paste the key into **API key**. Use **Show** if you want to check it.
3. Click **Connect**.

The key is kept in `sessionStorage` for that browser tab. Closing the tab signs
you out. No cookies are used.

If the key is rejected, the console clears it and asks again. That means the key
is wrong, revoked, expired, or was created with a different `API_KEY_PEPPER`.

### Step A3. Overview

The Overview shows the health of your flow for the last 7, 30, or 90 days.

- **OTP generated** — how many codes your application requested.
- **Verified** — how many users typed the right code.
- **Verification rate** — verified divided by generated, as a percentage.
- **Email failures** — deliveries that ended in `DEAD`.
- **Verification volume** — a daily chart of generated versus verified.
- **Recent verifications** and **recent deliveries** — the newest five of each.

If email failures are above zero, a notice links you to the Deliveries page.

### Step A4. Verifications

This page lists every verification, newest first.

1. Use the filter to show **All**, **Pending**, **Verified**, **Expired**, or
   **Invalidated**.
2. Read the columns: recipient, status, attempts used, resend count, created
   time, and expiry time.
3. Click **Load more** to fetch the next page.

A verification moves through these states:

| Status        | Meaning                                                               |
| ------------- | --------------------------------------------------------------------- |
| `PENDING`     | Waiting for the user to type the code.                                |
| `VERIFIED`    | The right code was entered. The code is now used up.                  |
| `EXPIRED`     | The time limit passed before the user typed the code.                 |
| `INVALIDATED` | Too many wrong attempts, or the code was replaced and then abandoned. |

### Step A5. Deliveries

This page lists every email attempt.

| Status       | Meaning                                              |
| ------------ | ---------------------------------------------------- |
| `PENDING`    | Queued, not sent yet.                                |
| `SENDING`    | A worker has taken it.                               |
| `SENT`       | The email provider accepted it.                      |
| `DEAD`       | Every retry failed. `lastError` holds the reason.    |
| `SUPERSEDED` | A newer code replaced this email before it went out. |

Use this page when a user says "I never got the email". Check `lastError` first.

### Step A6. API keys

1. Click **Create key**.
2. Fill in a **label** such as "Production server" or "Staging worker".
3. Choose **Live** or **Test**.
4. Tick the **scopes** the key needs. All are ticked by default.
5. Choose an **expiry**: never, 30 days, 90 days, or 1 year.
6. Click **Create key** and copy the secret immediately.

Rules to know:

- A new key can only hold scopes that the key you are signed in with already has.
- **Revoke** stops a key immediately. Revoked keys stay in the list so you can
  see what happened.
- Create one key per server or environment, so you can revoke one without
  breaking the others.

### Step A7. Branding

This page changes how your OTP email looks.

| Field        | Rule                                                                  |
| ------------ | --------------------------------------------------------------------- |
| Sender name  | 1–100 characters. Empty falls back to your company name.              |
| Logo URL     | Must start with `https://`. A square image at least 64×64 works best. |
| Brand colour | Six-digit hex, for example `#2563EB`.                                 |

The preview on the right updates as you type. Click **Save changes** to apply it.
The next email your tenant sends uses the new branding.

---

## Part B — the API

The base URL is your API host, for example `https://api.example.com` or
`http://127.0.0.1:8080` locally.

Every request needs one of these headers:

```
Authorization: Bearer <your key>
```

or

```
X-API-Key: <your key>
```

Interactive documentation is served at `/docs`. The raw OpenAPI document is at
`/docs/json`.

### Using Postman

The repository includes an importable collection at
`docs/postman/otpaas.postman_collection.json`.

1. In Postman, choose **Import** and pick that file.
2. Open the collection variables and set `apiKey` to your key and `email` to the
   address that should receive the code.
3. Run **1. Generate OTP**.
4. Run **2. Get latest code (Mailpit)**. It reads the newest email for that
   address and saves the six digits in the `code` variable.
5. Run **3. Verify OTP**.

The collection adds `Authorization: Bearer {{apiKey}}` to every API request.
Mailpit must be running at `http://localhost:8025`. Requests 4 and 5 resend a
code and read the current status.

### Step B1. Send a code

```powershell
$env:OTPAAS_API_KEY = "otpaas_live_..."

curl.exe -i -X POST "http://127.0.0.1:8080/v1/otp/generate" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY" `
  -H "Content-Type: application/json" `
  -H "Idempotency-Key: signup-2026-11-28-001" `
  -d '{"email":"user@example.com"}'
```

A successful call returns `201 Created` with a `location` header and a body like
this:

```json
{
  "id": "6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70",
  "status": "PENDING",
  "attempts": 0,
  "maxAttempts": 5,
  "resendCount": 0,
  "expiresAt": "2026-11-28T16:30:00.000Z",
  "verifiedAt": null,
  "createdAt": "2026-11-28T16:25:00.000Z"
}
```

What happened behind the scenes:

1. OTPaaS made a random six-digit code.
2. It stored the code hashed, and the email content encrypted.
3. It queued a delivery for the worker.
4. The worker sent the email.

The response does **not** contain the code. Save the `id`; you need it in the
next step.

The body also accepts an optional `metadata` object of string values. It is
carried through to the delivery payload.

### Step B2. Check the code

When the user types the six digits, send them back:

```powershell
curl.exe -i -X POST "http://127.0.0.1:8080/v1/otp/verify" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY" `
  -H "Content-Type: application/json" `
  -d '{"verificationId":"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70","code":"123456"}'
```

A correct code returns `200 OK`:

```json
{
  "id": "6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70",
  "status": "VERIFIED",
  "attempts": 1,
  "maxAttempts": 5,
  "resendCount": 0,
  "expiresAt": "2026-11-28T16:30:00.000Z",
  "verifiedAt": "2026-11-28T16:25:42.000Z",
  "createdAt": "2026-11-28T16:25:00.000Z",
  "attemptsRemaining": 4
}
```

The code is consumed on success. Sending the same verify request again returns
`200` with `attemptsRemaining: 0`; it is not an error.

A wrong code returns `401` with code `INVALID_CODE` and a message such as
`The code is incorrect. 3 attempts remaining.`

### Step B3. Resend a code

If the user did not get the email:

```powershell
curl.exe -i -X POST "http://127.0.0.1:8080/v1/otp/resend" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY" `
  -H "Content-Type: application/json" `
  -d '{"verificationId":"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70"}'
```

A resend:

- creates a new code inside the same verification,
- resets the attempt counter,
- restarts the expiry clock,
- marks the previous pending email `SUPERSEDED`.

Only the newest code works.

There is a cooldown (30 seconds by default) and a resend limit (3 by default).
Breaking either returns `429 RATE_LIMITED` with a `retry-after` header.
Resending an expired verification returns `410 VERIFICATION_EXPIRED`; resending
one that is verified or invalidated returns `409 VERIFICATION_NOT_ACTIVE`.

### Step B4. Look up a verification

```powershell
curl.exe "http://127.0.0.1:8080/v1/otp/verifications/6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY"
```

To list them:

```powershell
curl.exe "http://127.0.0.1:8080/v1/otp/verifications?limit=20&status=PENDING" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY"
```

| Query    | Meaning                                             | Default |
| -------- | --------------------------------------------------- | ------- |
| `limit`  | Page size, 1–100.                                   | 20      |
| `cursor` | Opaque value from the previous page.                | none    |
| `status` | `PENDING`, `VERIFIED`, `EXPIRED`, or `INVALIDATED`. | all     |

The response is `{ "items": [...], "nextCursor": "..." }`. When `nextCursor` is
`null`, you are on the last page. List items also include `email`; the single
verification response does not.

### Step B5. Read usage

```powershell
curl.exe "http://127.0.0.1:8080/v1/usage/summary?from=2026-11-01T00:00:00Z&to=2026-11-28T00:00:00Z" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY"
```

```json
{
  "clientId": "49836dd3-19f4-4a43-a019-ac8348f0c805",
  "from": "2026-11-01T00:00:00.000Z",
  "to": "2026-11-28T00:00:00.000Z",
  "total": 180,
  "counts": {
    "otp.generated": 60,
    "otp.resent": 4,
    "otp.verified": 52,
    "email.sent": 64,
    "email.failed": 0
  }
}
```

For a chart, use the series endpoint:

```powershell
curl.exe "http://127.0.0.1:8080/v1/usage/series?interval=day&from=2026-11-01T00:00:00Z&to=2026-11-28T00:00:00Z" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY"
```

| Query      | Meaning                     | Default             |
| ---------- | --------------------------- | ------------------- |
| `from`     | ISO 8601 date or date-time. | 30 days before `to` |
| `to`       | ISO 8601 date or date-time. | now                 |
| `interval` | `hour` or `day`.            | `day`               |

Rules: the window cannot exceed one year, and an `hour` series cannot span more
than 7 days. Empty buckets come back as zero so a chart has a continuous axis.

### Step B6. Read deliveries

```powershell
curl.exe "http://127.0.0.1:8080/v1/notifications/deliveries?limit=20" `
  -H "Authorization: Bearer $env:OTPAAS_API_KEY"
```

Each item has `id`, `verificationId`, `provider`, `status`, `attempts`,
`maxAttempts`, `lastError`, `nextAttemptAt`, `sentAt`, `createdAt`, and
`updatedAt`.

Recipients and email bodies are never included here. That is deliberate.

---

## Scopes

Give each key only what it needs.

| Scope          | Allows                                            |
| -------------- | ------------------------------------------------- |
| `otp:write`    | Generate, resend, and verify codes.               |
| `otp:read`     | List and read verifications, and list deliveries. |
| `usage:read`   | Read usage summary and series.                    |
| `keys:manage`  | List, create, and revoke API keys.                |
| `client:read`  | Read the tenant profile and branding.             |
| `client:write` | Update branding.                                  |

The console reads your profile with `client:read`. Without it you can still sign
in, but the tenant name stays blank. Each page then needs its own scope; a
missing scope shows "Not available for this key" instead of data.

## Limits and defaults

| Setting                  | Default       | Environment variable               |
| ------------------------ | ------------- | ---------------------------------- |
| Code lifetime            | 5 minutes     | `OTP_TTL_SECONDS`                  |
| Tries per code           | 5             | `OTP_MAX_ATTEMPTS`                 |
| Resend cooldown          | 30 seconds    | `OTP_RESEND_COOLDOWN_SECONDS`      |
| Resends per verification | 3             | `OTP_MAX_RESENDS`                  |
| Requests per tenant      | 60 per minute | `OTP_RATE_LIMIT_CLIENT_PER_MINUTE` |
| Requests per IP          | 30 per minute | `OTP_RATE_LIMIT_IP_PER_MINUTE`     |
| Requests per recipient   | 5 per hour    | `OTP_RATE_LIMIT_EMAIL_PER_HOUR`    |
| Email retries            | 5             | `EMAIL_MAX_ATTEMPTS`               |

Rate-limited responses are `429` and include `retry-after` in seconds.

## Errors

Every error is an RFC 9457 problem document:

```json
{
  "type": "https://otpaas.dev/problems/invalid_code",
  "title": "INVALID_CODE",
  "status": 401,
  "detail": "The code is incorrect. 4 attempts remaining.",
  "instance": "/v1/otp/verify",
  "code": "INVALID_CODE",
  "requestId": "0f0f0f0f-..."
}
```

Branch on `code`, not on `title` or `detail`. Quote `requestId` when you ask for
help.

| Status | Code                              | Meaning                                              | What to do                                |
| ------ | --------------------------------- | ---------------------------------------------------- | ----------------------------------------- |
| 400    | `VALIDATION_ERROR`                | A field is missing or malformed.                     | Read `errors[]` for the field and reason. |
| 400    | `INVALID_IDEMPOTENCY_KEY`         | The key is not 8–128 allowed characters.             | Use `A–Z a–z 0–9 . _ : -`.                |
| 401    | `UNAUTHORIZED`                    | The API key is missing, wrong, revoked, or expired.  | Create a new key.                         |
| 401    | `INVALID_CODE`                    | The user typed the wrong code.                       | Show the message; it includes tries left. |
| 403    | `INSUFFICIENT_SCOPE`              | The key lacks a scope this route needs.              | Create a key with that scope.             |
| 403    | `CLIENT_SUSPENDED`                | The tenant account is suspended.                     | Contact the operator.                     |
| 404    | `VERIFICATION_NOT_FOUND`          | No such verification for this tenant.                | Check the id.                             |
| 404    | `API_KEY_NOT_FOUND`               | No such key for this tenant.                         | Refresh the list.                         |
| 409    | `VERIFICATION_NOT_ACTIVE`         | The verification is already verified or invalidated. | Start a new one.                          |
| 409    | `IDEMPOTENCY_KEY_REUSED`          | Same key, different body.                            | Use a new key for a new request.          |
| 409    | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | The first request is still running.                  | Retry after the `retry-after` header.     |
| 410    | `VERIFICATION_EXPIRED`            | The code lifetime passed.                            | Resend or generate a new code.            |
| 429    | `RATE_LIMITED`                    | A limit was hit.                                     | Wait for `retry-after` seconds.           |
| 429    | `TOO_MANY_ATTEMPTS`               | The user used every try.                             | Generate a new verification.              |

## Idempotency

Send an `Idempotency-Key` header on `generate` and `resend` when a retry must not
create a second code.

- Format: 8–128 characters from `A–Z a–z 0–9 . _ : -`.
- Same key and same body within the TTL returns the original response.
- Same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.
- The default TTL is 24 hours.

Example: use one key per signup attempt, such as `signup-<userId>-<attemptId>`.

## Safety rules

1. **Never put an API key in a public web page or mobile app.** Anyone can read
   it. Call the OTP API from your backend, and let the backend hold the key.
2. **Use one key per environment.** A leaked staging key should never open
   production.
3. **Set an expiry** on keys you create for a short job.
4. **Revoke** a key the moment it leaks. Revocation is immediate.
5. **Do not log codes.** OTPaaS does not return them, and your application
   should not store them either.

The console is the one exception to rule 1: a person pastes their own key into
their own browser tab, and it stays in `sessionStorage`.

## Troubleshooting

**"A valid API key is required."**
The key is wrong, revoked, expired, or was made with a different
`API_KEY_PEPPER`. Create a new one on the server.

**"Not available for this key" in the console.**
The key is missing the scope for that page. Sign in with a key that has it, or
create one with the missing scope.

**The user never gets the email.**
Open **Deliveries**. If the status is `DEAD`, read `lastError`. If it is `SENT`,
ask the user to check spam, and check that the sending domain is verified with
your email provider.

**"The code is incorrect. 0 attempts remaining."**
The verification is used up. Call `generate` again; do not keep trying.

**`410 VERIFICATION_EXPIRED`.**
The 5-minute window closed. Resend also fails once a verification has expired, so
generate a new one.

**`429 RATE_LIMITED`.**
Wait for the number of seconds in `retry-after`. Per-recipient limits are the
easiest to hit during testing; use different addresses.

**The console signs me out by itself.**
Closing the tab clears `sessionStorage`. A `401` also signs you out, because the
key stopped working.

**Deliveries stay `PENDING` and no email arrives.**
The API is up but the worker is not running. Check `/health/ready` for Postgres
and Redis, then start the worker with `node dist/worker.js`.

## Where to go next

- `/docs` — interactive API reference with request and response schemas.
- `docs/architecture.md` — how the modules and the delivery pipeline fit together.
- `docs/deployment.md` — configuration, migrations, and the runbook.
- `docs/split-deployment.md` — console on Vercel, API on Botkeep.
