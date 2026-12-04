# Commander Auth user guide

Commander Auth provides email one-time passcode (OTP) verification as a clean, multi-tenant API. Your application requests and verifies codes from its backend while Commander Auth handles code generation, expiry, attempt limits, rate limiting, and branded email delivery.

## Overview

Email verification works as a short handshake between your user, your application backend, and Commander Auth. Keep every API call behind your server boundary so your API keys and verification state remain trusted.

### How verification works

1. **Request a code** — Your user enters their email address in your web or mobile app. Your server sends a `POST /v1/otp/generate` request with that address.
2. **Deliver to the inbox** — Commander Auth creates a verification challenge, sends a branded six-digit code directly to the recipient, and returns a `verificationId` to your server.
3. **Collect the digits** — Your application stores `verificationId` inside the user's server-side session and renders a six-digit code input screen.
4. **Verify on submission** — When the user submits the code, your server forwards it with the stored `verificationId` to `POST /v1/otp/verify`.
5. **Grant access** — Commander Auth returns `VERIFIED` (or a clear error code such as `INVALID_CODE` with remaining tries), and your application marks the user's email as verified or completes sign-in.

### Core guarantees

> **Zero code exposure:** Commander Auth never returns a six-digit passcode in an API response or console view. Codes are delivered strictly to the recipient's email inbox.

- **Server-side credential boundary:** Authenticate API requests from your backend services only. Never ship `cauth_live_` or `cauth_test_` secrets inside browser JavaScript, native mobile binaries, or public repositories.
- **Short lifetime & capped tries:** Each challenge expires after **5 minutes** and permits up to **5 incorrect verification attempts** before automatic invalidation.
- **Single-use consumption:** Once verified, a code is consumed atomically. Repeating the exact same verify call returns `200 OK` with `attemptsRemaining: 0`, allowing safe recovery from network timeouts.
- **Retry-safe generation:** Sending an `Idempotency-Key` on generate or resend calls prevents accidental duplicate emails if your server retries an interrupted request.

## Quickstart setup

Follow these steps to integrate Commander Auth into a production application from start to finish.

### 1. Create your account

Open [https://commander-auth.vercel.app/signup](https://commander-auth.vercel.app/signup) and enter:

- Your full name
- Your organization or company name
- Your work email address
- A password of at least **10 characters**

Select **Create account**. Commander Auth provisions your user profile (`OWNER` role), your primary organization workspace, a starter project named **Default**, and an authenticated console session.

### 2. Organize projects and allowed origins

Open **Projects** in the [web console](https://commander-auth.vercel.app/dashboard/). Every organization begins with **Default**, and you can create dedicated projects for separate products or deployment stages (for example, `Web Production` and `Mobile Production`).

For each project you can configure:

- **Project name** — A clear identifier (1–80 characters).
- **Allowed origins** — Up to 20 exact origin URLs (such as `https://app.example.com`) permitted for browser-facing policies associated with that project's keys. Include scheme and host with no trailing slash.

### 3. Issue a scoped API key

1. Navigate to **API keys** in the console sidebar and select **Create key**.
2. Enter a descriptive **Label**, such as `Checkout API — Production`.
3. Select the **Project** that owns the key, or choose **Organization-wide**.
4. Select the key classification (**Live** or **Test**) for your operational workflow.
5. Grant only the **Scopes** required by that service. Standard server OTP integrations only need `otp:write` and `otp:read`.
6. Pick an **Expiry** window (`30 days`, `90 days`, `1 year`, or `Never`).
7. Select **Create key** and copy the secret immediately.

Keys follow this format:

```text
cauth_live_c7d176b13cd9f4e3_bf69b56afa5eaf30...
```

> **Copy your key once:** Commander Auth stores only an irreversible cryptographic digest of the secret. The full value cannot be displayed again after closing the creation dialog.

### 4. Store credentials securely

Add your API base URL and API key to your server's secrets manager or deployment runtime environment:

```text
CAUTH_API_URL=https://commander-auth.onrender.com
CAUTH_API_KEY=cauth_live_...
```

Send server-to-server API requests to `https://commander-auth.onrender.com`, and manage workspaces in the web console at [https://commander-auth.vercel.app/dashboard/](https://commander-auth.vercel.app/dashboard/).

### 5. Send a verification code

Call `POST /v1/otp/generate` from your backend whenever a user initiates signup, sign-in, or an email change.

> **Shell syntax note:** Multi-line `\` continuations and `'...'` single-quoted JSON only work in **macOS / Linux / Git Bash**. In **Windows Command Prompt (`cmd.exe`)**, paste the single-line command with `\"` escaped quotes; in **PowerShell**, use `Invoke-RestMethod` (or `curl.exe`, since `curl` aliases `Invoke-WebRequest`).

**macOS / Linux / Git Bash**

```bash
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/generate" \
  -H "Authorization: Bearer $CAUTH_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: signup-usr_8412-attempt-1" \
  -d '{
    "email": "user@example.com",
    "metadata": {
      "userId": "usr_8412",
      "flow": "signup"
    }
  }'
```

**Windows Command Prompt (`cmd.exe`)**

```cmd
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/generate" -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" -H "Idempotency-Key: signup-usr_8412-attempt-1" -d "{\"email\":\"user@example.com\",\"metadata\":{\"userId\":\"usr_8412\",\"flow\":\"signup\"}}"
```

**Windows PowerShell**

```powershell
Invoke-RestMethod -Method Post -Uri "https://commander-auth.onrender.com/v1/otp/generate" `
  -Headers @{ Authorization = "Bearer YOUR_API_KEY"; "Idempotency-Key" = "signup-usr_8412-attempt-1" } `
  -ContentType "application/json" `
  -Body '{"email":"user@example.com","metadata":{"userId":"usr_8412","flow":"signup"}}'
```

A successful request returns `201 Created` with a `Location` response header and a verification resource:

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

Store `id` (`verificationId`) server-side in the user's session or encrypted cookie alongside the email address you verified. You may pass an optional flat `metadata` object of string key-value pairs to associate your internal identifiers with the delivery record.

### 6. Verify the submitted code

When the user types the six-digit code into your UI, submit it from your server alongside the session-bound `verificationId`:

**macOS / Linux / Git Bash**

```bash
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/verify" \
  -H "Authorization: Bearer $CAUTH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "verificationId": "6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70",
    "code": "482910"
  }'
```

**Windows Command Prompt (`cmd.exe`)**

```cmd
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/verify" -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" -d "{\"verificationId\":\"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70\",\"code\":\"482910\"}"
```

**Windows PowerShell**

```powershell
Invoke-RestMethod -Method Post -Uri "https://commander-auth.onrender.com/v1/otp/verify" `
  -Headers @{ Authorization = "Bearer YOUR_API_KEY" } `
  -ContentType "application/json" `
  -Body '{"verificationId":"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70","code":"482910"}'
```

When the code matches, Commander Auth returns `200 OK`:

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

Once `status` is `"VERIFIED"`, update the email verification flag in your application database and clear the pending `verificationId` from the user's session.

- An incorrect code returns HTTP `401` with `code: "INVALID_CODE"` and a `detail` string indicating remaining tries (for example, `The code is incorrect. 4 attempts remaining.`).
- Submitting an identical `verify` request after a challenge is already `VERIFIED` returns `200 OK` with `attemptsRemaining: 0`, making duplicate form clicks safe.

### 7. Handle resends and outcomes

If the recipient does not see the email after the cooldown expires, let them request a fresh code:

**macOS / Linux / Git Bash**

```bash
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/resend" \
  -H "Authorization: Bearer $CAUTH_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: resend-usr_8412-1" \
  -d '{
    "verificationId": "6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70"
  }'
```

**Windows Command Prompt (`cmd.exe`)**

```cmd
curl -i -X POST "https://commander-auth.onrender.com/v1/otp/resend" -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" -H "Idempotency-Key: resend-usr_8412-1" -d "{\"verificationId\":\"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70\"}"
```

**Windows PowerShell**

```powershell
Invoke-RestMethod -Method Post -Uri "https://commander-auth.onrender.com/v1/otp/resend" `
  -Headers @{ Authorization = "Bearer YOUR_API_KEY"; "Idempotency-Key" = "resend-usr_8412-1" } `
  -ContentType "application/json" `
  -Body '{"verificationId":"6f1c2a9e-1d4b-4c1e-9a7f-2b3c4d5e6f70"}'
```

Resending issues a new six-digit code inside the **same** verification ID, resets the wrong-attempt counter to `0`, and restarts the 5-minute expiration clock. Any earlier unsent delivery for that challenge is marked `SUPERSEDED`, and previous codes immediately stop working. Each verification supports up to **3 resends** with a **30-second** cooldown between sends.

Map every API outcome to predictable, user-friendly UI feedback:

| API error code            | Recommended user message                            | Application action                                      |
| ------------------------- | --------------------------------------------------- | ------------------------------------------------------- |
| `INVALID_CODE`            | "That code does not match. Please try again."       | Keep the verification screen open and focus the input.  |
| `TOO_MANY_ATTEMPTS`       | "Too many incorrect tries. Request a new code."     | Clear the session `verificationId` and prompt restart.  |
| `VERIFICATION_EXPIRED`    | "This code has expired. Request a fresh code."      | Return to the send-code step and start a new challenge. |
| `VERIFICATION_NOT_ACTIVE` | "This code is no longer active. Request a new one." | Clear stale state and start a new verification.         |
| `RATE_LIMITED`            | "Please wait before requesting another code."       | Disable the trigger button for `retry-after` seconds.   |

## Verification lifecycle

Understanding both challenge states and outbound email delivery states helps your support team diagnose user issues quickly without exposing sensitive tokens.

### Challenge status states

Every record returned by `/v1/otp/*` reports one of four `status` values:

| Status        | Description                                                           | Can verify?                            | Can resend?                        |
| ------------- | --------------------------------------------------------------------- | -------------------------------------- | ---------------------------------- |
| `PENDING`     | Active challenge awaiting the six-digit code before `expiresAt`.      | Yes                                    | Yes (after cooldown)               |
| `VERIFIED`    | Code matched and was consumed atomically (`verifiedAt` populated).    | Returns `200` (`attemptsRemaining: 0`) | No (`409 VERIFICATION_NOT_ACTIVE`) |
| `EXPIRED`     | Passed the 5-minute validity window without verification.             | No (`410 VERIFICATION_EXPIRED`)        | No (`410 VERIFICATION_EXPIRED`)    |
| `INVALIDATED` | Exhausted all 5 verification attempts or replaced after invalidation. | No (`409 VERIFICATION_NOT_ACTIVE`)     | No (`409 VERIFICATION_NOT_ACTIVE`) |

### Email delivery states

Each email dispatch tracked under `/v1/notifications/deliveries` and the console **Deliveries** view progresses through these states:

| Status       | Meaning                                                              | Operational guidance                                                             |
| ------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `PENDING`    | Enqueued and scheduled for outbound dispatch.                        | Normal transient state immediately after `generate` or `resend`.                 |
| `SENDING`    | Dispatched and awaiting confirmation from the upstream mail carrier. | Wait a few seconds before re-checking status.                                    |
| `SENT`       | Accepted by the outbound mail provider for recipient delivery.       | Ask the recipient to inspect Spam/Promotions or corporate quarantine.            |
| `DEAD`       | All automatic delivery retries failed permanently.                   | Inspect `lastError` in **Deliveries** to identify bounce or suppression reasons. |
| `SUPERSEDED` | Cancelled before dispatch because the user triggered `resend`.       | Expected whenever a newer code replaces a queued earlier message.                |

## Server integration

### Bind challenges to a user session

Always associate `verificationId` with the active server session, signed token, or short-lived server record belonging to the person requesting verification.

> **Security rule:** Never send `verificationId` in a hidden HTML field or accept an unsigned `verificationId` from a browser payload. Doing so could allow an attacker to submit their own challenge ID while claiming someone else's email address in your app.

Bind **both** the `verificationId` and the `email` address in session state when calling `/v1/otp/generate`, then verify using the stored pair before marking `email` verified in your database.

### TypeScript / Node.js client

Save this server-only module (`src/lib/commander-auth.ts`). It relies strictly on standard `fetch` (Node.js 18+) with explicit request timeouts and structured RFC 9457 error handling:

```typescript
// Server-side only. Never bundle or import in client/browser code.
const BASE_URL = process.env.CAUTH_API_URL;
const API_KEY = process.env.CAUTH_API_KEY;

if (!BASE_URL || !API_KEY) {
  throw new Error('CAUTH_API_URL and CAUTH_API_KEY must be configured.');
}

export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'INVALIDATED';

export interface Verification {
  id: string;
  status: VerificationStatus;
  attempts: number;
  maxAttempts: number;
  resendCount: number;
  expiresAt: string;
  verifiedAt: string | null;
  createdAt: string;
  attemptsRemaining?: number;
}

export class CommanderAuthError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly retryAfter?: string | null;

  constructor(
    payload: {
      code?: string;
      detail?: string;
      requestId?: string;
    },
    status: number,
    retryAfter: string | null,
  ) {
    super(payload.detail ?? `Commander Auth request failed (${status})`);
    this.name = 'CommanderAuthError';
    this.code = payload.code ?? 'UNKNOWN';
    this.status = status;
    this.requestId = payload.requestId;
    this.retryAfter = retryAfter;
  }
}

async function request<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
  };

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });

  const data = (await response.json().catch(() => ({}))) as {
    code?: string;
    detail?: string;
    requestId?: string;
  };

  if (!response.ok) {
    throw new CommanderAuthError(data, response.status, response.headers.get('retry-after'));
  }

  return data as T;
}

export function sendOtp(
  email: string,
  options?: { metadata?: Record<string, string>; idempotencyKey?: string },
): Promise<Verification> {
  const body = options?.metadata ? { email, metadata: options.metadata } : { email };
  return request<Verification>('/v1/otp/generate', {
    body,
    idempotencyKey: options?.idempotencyKey,
  });
}

export function verifyOtp(verificationId: string, code: string): Promise<Verification> {
  return request<Verification>('/v1/otp/verify', {
    body: { verificationId, code },
  });
}

export function resendOtp(verificationId: string, idempotencyKey?: string): Promise<Verification> {
  return request<Verification>('/v1/otp/resend', {
    body: { verificationId },
    idempotencyKey,
  });
}

export function getVerification(verificationId: string): Promise<Verification> {
  return request<Verification>(`/v1/otp/verifications/${verificationId}`);
}
```

### Express server routes

Wire your backend endpoints so the browser interacts exclusively with your own domain routes while `verificationId` stays locked inside `request.session`:

```javascript
import crypto from 'node:crypto';
import { CommanderAuthError, resendOtp, sendOtp, verifyOtp } from './commander-auth.js';

app.post('/api/auth/send-code', async (req, res) => {
  const { email } = req.body;

  if (typeof email !== 'string' || email.trim().length === 0 || email.length > 254) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Enter a valid email.' });
  }

  try {
    const attemptKey = `otp-${crypto.randomUUID()}`;
    const challenge = await sendOtp(email.trim(), { idempotencyKey: attemptKey });

    req.session.otpId = challenge.id;
    req.session.otpEmail = email.trim();

    return res.status(201).json({ expiresAt: challenge.expiresAt });
  } catch (error) {
    return sendErrorResponse(error, res);
  }
});

app.post('/api/auth/verify-code', async (req, res) => {
  const { code } = req.body;
  const verificationId = req.session.otpId;
  const email = req.session.otpEmail;

  if (!verificationId || !email) {
    return res.status(409).json({ error: 'NO_ACTIVE_CODE', message: 'Request a code first.' });
  }

  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Enter all 6 digits.' });
  }

  try {
    await verifyOtp(verificationId, code);

    // Mark this address verified inside your database using the session-bound email.
    await markEmailVerified(email);

    req.session.otpId = undefined;
    req.session.otpEmail = undefined;

    return res.json({ verified: true });
  } catch (error) {
    return sendErrorResponse(error, res);
  }
});

app.post('/api/auth/resend-code', async (req, res) => {
  const verificationId = req.session.otpId;

  if (!verificationId) {
    return res.status(409).json({ error: 'NO_ACTIVE_CODE', message: 'Request a code first.' });
  }

  try {
    const challenge = await resendOtp(verificationId, `resend-${crypto.randomUUID()}`);
    return res.json({ expiresAt: challenge.expiresAt, resendCount: challenge.resendCount });
  } catch (error) {
    return sendErrorResponse(error, res);
  }
});

function sendErrorResponse(error, res) {
  if (error instanceof CommanderAuthError) {
    if (error.code === 'INVALID_CODE') {
      return res.status(400).json({ error: error.code, message: error.message });
    }

    if (error.code === 'RATE_LIMITED' && error.retryAfter) {
      return res
        .status(429)
        .set('Retry-After', error.retryAfter)
        .json({ error: error.code, message: 'Too many requests. Please wait shortly.' });
    }

    if (
      error.code === 'VERIFICATION_EXPIRED' ||
      error.code === 'VERIFICATION_NOT_ACTIVE' ||
      error.code === 'TOO_MANY_ATTEMPTS'
    ) {
      return res.status(410).json({ error: error.code, message: error.message });
    }

    console.error('Commander Auth error', {
      code: error.code,
      status: error.status,
      requestId: error.requestId,
    });
  }

  return res.status(502).json({
    error: 'OTP_UNAVAILABLE',
    message: 'Unable to complete verification right now. Please try again.',
  });
}
```

### Python (FastAPI) client

For Python services, use `httpx` with explicit timeouts and structured error propagation:

```python
import os
from typing import Any
import httpx

BASE_URL = os.environ["CAUTH_API_URL"]
API_KEY = os.environ["CAUTH_API_KEY"]


class CommanderAuthError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status: int,
        request_id: str | None = None,
        retry_after: str | None = None,
    ):
        super().__init__(message)
        self.code = code
        self.status = status
        self.request_id = request_id
        self.retry_after = retry_after


async def _call(
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    headers = {"Authorization": f"Bearer {API_KEY}"}
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key

    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.request(method, f"{BASE_URL}{path}", headers=headers, json=body)

    payload = response.json() if response.content else {}

    if response.status_code >= 400:
        raise CommanderAuthError(
            code=payload.get("code", "UNKNOWN"),
            message=payload.get("detail", f"Commander Auth failed ({response.status_code})"),
            status=response.status_code,
            request_id=payload.get("requestId"),
            retry_after=response.headers.get("retry-after"),
        )

    return payload


async def send_otp(
    email: str,
    metadata: dict[str, str] | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {"email": email}
    if metadata:
        body["metadata"] = metadata
    return await _call("POST", "/v1/otp/generate", body, idempotency_key)


async def verify_otp(verification_id: str, code: str) -> dict[str, Any]:
    return await _call("POST", "/v1/otp/verify", {"verificationId": verification_id, "code": code})


async def resend_otp(verification_id: str, idempotency_key: str | None = None) -> dict[str, Any]:
    return await _call("POST", "/v1/otp/resend", {"verificationId": verification_id}, idempotency_key)
```

### Frontend UX guidelines

Give end users a fast, accessible code-entry experience:

- **Mobile keyboard & autofill:** Render the input with `type="text"`, `inputMode="numeric"`, `autoComplete="one-time-code"`, `pattern="[0-9]{6}"`, and `maxLength={6}`.
- **Visible expiry & resend timer:** Start a **30-second** countdown immediately after sending before enabling **Resend code**, and disable resend once 3 resends have been used (`resendCount >= 3`).
- **Clear alert announcements:** Display validation and `INVALID_CODE` messages inside a `role="alert"` region so screen readers announce remaining attempts immediately.
- **No auto-leakage:** Never echo the email address back unnecessarily after unauthenticated errors; show generic instructions until ownership is verified.

### AI coding assistant prompt

Pass the full block below to your coding assistant alongside your repository (replace `https://commander-auth.onrender.com` only if you run a custom API domain):

```prompt
You are adding email OTP (one-time passcode) verification to my application using Commander Auth as the verification provider.

ROLE OF COMMANDER AUTH
My backend asks Commander Auth to send a 6-digit code to a user's email address. The user types that code into my UI, and my backend sends it back to Commander Auth for verification. Commander Auth never exposes the plaintext code in any HTTP response.

ENVIRONMENT CONFIGURATION
- Base URL: https://commander-auth.onrender.com
- API key: read from the server environment variable CAUTH_API_KEY
- Send JSON requests with header: Authorization: Bearer <CAUTH_API_KEY>
- Strictly keep credentials on the server. Never expose CAUTH_API_KEY in client bundles, mobile apps, or public repositories.

API CONTRACT (use these exact endpoints, fields, and statuses)
1. POST /v1/otp/generate
   Body: {"email":"user@example.com","metadata":{"userId":"abc"}}
   metadata is optional and all values must be strings.
   201 response: {"id":"<uuid>","status":"PENDING","attempts":0,"maxAttempts":5,"resendCount":0,"expiresAt":"<iso>","verifiedAt":null,"createdAt":"<iso>"}
   Store id (as verificationId) and the target email inside the user's server-side session or signed server token; never expose verificationId as an editable client input.
2. POST /v1/otp/verify
   Body: {"verificationId":"<uuid>","code":"123456"}
   200 response: {"id":"<uuid>","status":"VERIFIED","attempts":1,"maxAttempts":5,"resendCount":0,"expiresAt":"<iso>","verifiedAt":"<iso>","createdAt":"<iso>","attemptsRemaining":4}
   401 INVALID_CODE means the submitted code did not match; detail describes remaining attempts.
3. POST /v1/otp/resend
   Body: {"verificationId":"<uuid>"}
   Returns 200 with the refreshed verification object.
4. GET /v1/otp/verifications/<id>
   Returns the current verification status.

PRODUCTION RULES
- Invoke Commander Auth exclusively from backend routes or server actions.
- Never log six-digit codes or Authorization headers.
- Challenges expire in 5 minutes and allow 5 wrong guesses before invalidation.
- Resends enforce a 30-second cooldown and a limit of 3 per verification; resending invalidates all earlier codes.
- Send an Idempotency-Key header (8-128 chars from A-Z a-z 0-9 . _ : -) on generate and resend for each distinct user attempt.
- Errors follow RFC 9457 application/problem+json. Branch strictly on the machine-readable code field, never detail text.
- Handle 429 RATE_LIMITED using the retry-after header (seconds).
- Handle 410 VERIFICATION_EXPIRED, 409 VERIFICATION_NOT_ACTIVE, and 429 TOO_MANY_ATTEMPTS by clearing pending session state and prompting a fresh challenge.

DELIVERABLES
1. A server-side OTP client module with request timeouts and structured RFC 9457 error parsing.
2. Backend routes/handlers for sending, verifying (persisting verified status on success), and resending codes using session-bound verificationId.
3. Accessible frontend code-entry UX with numeric/one-time-code hints, a 30-second resend countdown, a 3-resend cap, and clear error messaging.

Match my project's existing framework conventions, folder structure, validation library, and logging setup without inventing extra endpoints or schema fields.
```

## API reference

### Base URL and authentication

Send server-to-server API requests directly to **`https://commander-auth.onrender.com`** (the frontend web host also proxies `/v1/*` and `/docs` at [https://commander-auth.vercel.app](https://commander-auth.vercel.app)). Authenticate every API request with one of the following headers:

```text
Authorization: Bearer cauth_live_...
```

Or for integrations that restrict `Authorization` header customization:

```text
X-API-Key: cauth_live_...
```

| Surface                  | Live URL                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API Base URL             | `https://commander-auth.onrender.com`                                                                                                                                                       |
| Web Console              | [https://commander-auth.vercel.app/dashboard/](https://commander-auth.vercel.app/dashboard/)                                                                                                |
| Sign up / Sign in        | [https://commander-auth.vercel.app/signup](https://commander-auth.vercel.app/signup) · [https://commander-auth.vercel.app/login](https://commander-auth.vercel.app/login)                   |
| User Guide               | [https://commander-auth.vercel.app/dashboard/guide](https://commander-auth.vercel.app/dashboard/guide)                                                                                      |
| Interactive OpenAPI Docs | [https://commander-auth.vercel.app/docs](https://commander-auth.vercel.app/docs) · [https://commander-auth.onrender.com/docs](https://commander-auth.onrender.com/docs)                     |
| OpenAPI JSON Spec        | [https://commander-auth.vercel.app/docs/json](https://commander-auth.vercel.app/docs/json) · [https://commander-auth.onrender.com/docs/json](https://commander-auth.onrender.com/docs/json) |
| Health / Readiness Probe | `GET https://commander-auth.onrender.com/health/live` · [https://commander-auth.onrender.com/health/ready](https://commander-auth.onrender.com/health/ready)                                |

### Generate a code

`POST /v1/otp/generate` · Scope: `otp:write` · Optional header: `Idempotency-Key`

| Field      | Type   | Required | Description                                                                 |
| ---------- | ------ | -------- | --------------------------------------------------------------------------- |
| `email`    | string | Yes      | Recipient email address (whitespace is trimmed automatically).              |
| `metadata` | object | No       | Flat key-value map (`Record<string, string>`) attached to delivery records. |

Returns `201 Created`, sets a `Location: /v1/otp/verifications/:id` header, and returns the verification object with `status: "PENDING"`.

### Verify a code

`POST /v1/otp/verify` · Scope: `otp:write`

| Field            | Type          | Required | Description                                      |
| ---------------- | ------------- | -------- | ------------------------------------------------ |
| `verificationId` | string (UUID) | Yes      | The `id` returned when generating the challenge. |
| `code`           | string        | Yes      | Exactly six numeric digits matching `^\d{6}$`.   |

Returns `200 OK` with `status: "VERIFIED"`, `verifiedAt`, and `attemptsRemaining`. Re-submitting an already verified challenge returns `200 OK` with `attemptsRemaining: 0`.

### Resend a code

`POST /v1/otp/resend` · Scope: `otp:write` · Optional header: `Idempotency-Key`

| Field            | Type          | Required | Description                                              |
| ---------------- | ------------- | -------- | -------------------------------------------------------- |
| `verificationId` | string (UUID) | Yes      | Active verification to rotate with a new six-digit code. |

Returns `200 OK` with the updated verification (`attempts` reset to `0`, `resendCount` incremented, refreshed `expiresAt`). Any queued previous email transitions to `SUPERSEDED`.

### Read and list verifications

`GET /v1/otp/verifications/:id` · Scope: `otp:read`

Returns the current verification status object (`404 VERIFICATION_NOT_FOUND` if unknown or owned by another organization).

`GET /v1/otp/verifications` · Scope: `otp:read`

| Query param | Type    | Default | Description                                                   |
| ----------- | ------- | ------- | ------------------------------------------------------------- |
| `limit`     | integer | `20`    | Page size between `1` and `100`.                              |
| `cursor`    | string  | —       | Opaque keyset pagination cursor returned by the prior page.   |
| `status`    | enum    | All     | Filter by `PENDING`, `VERIFIED`, `EXPIRED`, or `INVALIDATED`. |

Returns `{ "items": [...], "nextCursor": "..." }`. Each item includes `email`. When `nextCursor` is `null`, you have reached the last page.

### Email delivery logs

`GET /v1/notifications/deliveries` · Scope: `otp:read`

Accepts keyset pagination query params (`limit` 1–100, `cursor`). Each delivery item exposes:

`id`, `verificationId`, `provider`, `status` (`PENDING`, `SENDING`, `SENT`, `DEAD`, `SUPERSEDED`), `attempts`, `maxAttempts`, `lastError`, `nextAttemptAt`, `sentAt`, `createdAt`, and `updatedAt`.

For recipient privacy, email addresses and passcode payloads are never exposed in delivery endpoints.

### Usage metrics and time series

`GET /v1/usage/summary` · Scope: `usage:read`

Query params: optional ISO 8601 `from` and `to` timestamps (defaults to the trailing 30 days; maximum range 1 year). Returns aggregated totals and breakdown counts:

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

`GET /v1/usage/series` · Scope: `usage:read`

Accepts `from`, `to`, and `interval` (`day` default, or `hour`). Returns timestamped buckets (`points[]`). Hourly intervals cannot span more than **7 days**, and daily series cannot exceed **1 year**.

### Projects, branding, and key APIs

Manage workspace resources programmatically using appropriately scoped keys:

| Resource              | Endpoints                                                                                    | Required scope                 | Notes                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Organization branding | `GET /v1/clients/me`, `PATCH /v1/clients/me`                                                 | `client:read` / `client:write` | Read or update `displayName`, `logoUrl` (`https://`), and `brandColor` (`#RRGGBB`). Pass `null` to clear a field. |
| Projects              | `GET /v1/projects`, `POST /v1/projects`, `PATCH /v1/projects/:id`, `DELETE /v1/projects/:id` | `client:read` / `client:write` | Manage project names (1–80 chars) and `allowedOrigins` (up to 20 origins).                                        |
| API keys              | `GET /v1/api-keys`, `POST /v1/api-keys`, `DELETE /v1/api-keys/:id`                           | `keys:manage`                  | List keys, issue keys limited to a subset of caller scopes, or revoke immediately (`DELETE`).                     |

## Idempotency and limits

### Idempotency keys

Attach `Idempotency-Key` on `POST /v1/otp/generate` and `POST /v1/otp/resend` whenever your HTTP client or queue retries failed network connections:

- **Allowed format:** `8` to `128` characters matching `[A-Za-z0-9._:-]` (for example, `signup-usr_8412-attempt-1`).
- **Safe replay (24 hours):** Re-sending the identical key and JSON body within 24 hours returns the original HTTP response without dispatching another email.
- **Payload mismatch:** Reusing a key with different request parameters returns `409 IDEMPOTENCY_KEY_REUSED`.
- **Concurrent duplicate:** Sending a duplicate request before the first call finishes returns `409 IDEMPOTENCY_REQUEST_IN_PROGRESS` with `Retry-After: 1`.

Always scope keys per verification attempt rather than reusing a permanent ID across multiple signups by the same user.

### Platform defaults and quotas

| Capability              | Default limit             | Scope / behavior                                                        |
| ----------------------- | ------------------------- | ----------------------------------------------------------------------- |
| Code lifetime           | **5 minutes**             | Fixed challenge window per generated/resent code.                       |
| Verification attempts   | **5 tries**               | Resets to `0` on `resend`; 5 wrong tries sets `INVALIDATED`.            |
| Resend cooldown         | **30 seconds**            | Minimum wait between `generate`/`resend` calls on a challenge.          |
| Max resends             | **3 resends**             | Maximum code rotations per `verificationId`.                            |
| Organization throughput | **60 req / min**          | Shared OTP request ceiling per organization tenant.                     |
| Caller IP throughput    | **30 req / min**          | Shared OTP request ceiling per source IP address.                       |
| Recipient quota         | **5 req / hour**          | Per normalized recipient email protection limit.                        |
| Delivery attempts       | **Up to 5 tries**         | Automated exponential backoff retries on transient provider errors.     |
| History retention       | **30 days** / **90 days** | Verifications & deliveries kept 30 days; aggregated usage kept 90 days. |

### Handling rate limits

When a cooldown, throughput limit, or recipient quota is reached, Commander Auth returns `429 RATE_LIMITED` along with a `retry-after` header stating the wait time in integer seconds. Surface that countdown directly in your UI instead of automatically retrying in a tight loop.

## Error reference

### RFC 9457 problem format

All error responses return `Content-Type: application/problem+json` following RFC 9457:

```json
{
  "type": "https://commander-auth.dev/problems/invalid_code",
  "title": "INVALID_CODE",
  "status": 401,
  "detail": "The code is incorrect. 4 attempts remaining.",
  "instance": "/v1/otp/verify",
  "code": "INVALID_CODE",
  "requestId": "9f8c7b6a-5e4d-3c2b-1a0f-9e8d7c6b5a4f"
}
```

> **Branch on `code`, not `detail`:** Human-readable `detail` sentences may include dynamic counts or updated phrasing. Always inspect `code` in application logic, and record `requestId` in your server logs for diagnostics.

Validation failures (`400 VALIDATION_ERROR`) also include an `errors` array detailing offending fields (`[{ "path": "email", "message": "..." }]`).

### Error code catalog

| HTTP Status | `code`                            | Trigger condition                                                | Recommended handling                                                 |
| ----------- | --------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| `400`       | `VALIDATION_ERROR`                | Missing field, invalid email, or non-6-digit code                | Inspect `errors[]`; prompt user with field validation error.         |
| `400`       | `INVALID_IDEMPOTENCY_KEY`         | Header fails `[A-Za-z0-9._:-]{8,128}` constraint                 | Generate valid UUID-backed or slugged keys per attempt.              |
| `401`       | `UNAUTHORIZED`                    | Missing, malformed, expired, or revoked API key/session          | Verify secret configuration in server environment or sign in again.  |
| `401`       | `INVALID_CODE`                    | Submitted six-digit code does not match challenge                | Inform the user using `detail` remaining tries or a friendly prompt. |
| `403`       | `INSUFFICIENT_SCOPE`              | API key or role lacks route scope, or tries to grant wider scope | Re-issue key with required scope (e.g., `otp:write`).                |
| `403`       | `CLIENT_SUSPENDED`                | Organization account is currently suspended                      | Escalate to organization administration.                             |
| `403`       | `INVALID_ORIGIN`                  | Browser session request arrived from an untrusted origin         | Ensure console interactions happen from your verified frontend host. |
| `404`       | `VERIFICATION_NOT_FOUND`          | Verification ID unknown or owned by another organization         | Check stored session ID or restart the verification flow.            |
| `404`       | `PROJECT_NOT_FOUND`               | Referenced project ID does not belong to organization            | Verify the selected `projectId` via `/v1/projects`.                  |
| `404`       | `API_KEY_NOT_FOUND`               | Referenced API key ID not found during revocation                | Confirm the key ID via `/v1/api-keys`.                               |
| `409`       | `VERIFICATION_NOT_ACTIVE`         | Challenge already verified (on resend) or invalidated            | Clear session ID and issue a new challenge.                          |
| `409`       | `IDEMPOTENCY_KEY_REUSED`          | Idempotency key reused with a different request payload          | Generate a new unique `Idempotency-Key` for distinct payloads.       |
| `409`       | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | First request using this key is still executing                  | Pause for `retry-after` seconds (1s) and retry cleanly.              |
| `410`       | `VERIFICATION_EXPIRED`            | Five-minute challenge validity window elapsed                    | Start a fresh challenge via `/v1/otp/generate`.                      |
| `429`       | `RATE_LIMITED`                    | Resend cooldown, IP limit, tenant limit, or email quota exceeded | Read `retry-after` header (seconds) and display cooldown UI.         |
| `429`       | `TOO_MANY_ATTEMPTS`               | Maximum incorrect attempts (5) reached for challenge             | Clear session challenge and ask user to generate a new code.         |

## Console administration

Manage tenants, team workflows, branding, and live diagnostics from the web console at [https://commander-auth.vercel.app/dashboard/](https://commander-auth.vercel.app/dashboard/).

### Signing in and key sessions

- **Account session:** Sign in at [https://commander-auth.vercel.app/login](https://commander-auth.vercel.app/login) to receive a secure `httpOnly` browser cookie (`30-day` duration). Switching organizations applies across tabs within your session.
- **Scoped API key access:** Select **Use an API key instead** on [https://commander-auth.vercel.app/login](https://commander-auth.vercel.app/login) to inspect a tenant using a provisioned key stored solely in tab-scoped `sessionStorage`. Pages requiring scopes that key lacks will indicate insufficient permissions without exposing unauthorized controls.

### Organizations and workspace switching

You can create and administer multiple isolated organizations from a single login:

- Use the **organization selector** in the console sidebar to switch workspaces immediately.
- Click **+** next to the selector to create an additional organization; you automatically become its `OWNER`. Subsequent organizations automatically receive a unique contact tag derived from your email.

### Managing projects and origins

Open **Projects** to organize keys by application surface or environment:

- Create isolated projects for distinct web apps, mobile backends, or regional deployments.
- Specify **Allowed origins** (one `https://` origin per line, up to 20 per project) to define trusted browser origins associated with keys in that project.

### Creating and rotating API keys

Adopt zero-downtime key rotation in production:

1. In **API keys**, issue a replacement key with the exact project and least-privilege scopes required.
2. Deploy the new key into your backend secrets store and verify `lastUsedAt` updates cleanly in the console.
3. Immediately click **Revoke** on the legacy key; revocation takes effect instantaneously across all endpoints.

> **Project deletion note:** Deleting a project does not automatically revoke API keys previously assigned to it. Always revoke retired keys explicitly.

### Monitoring overview, verifications, and deliveries

- **Overview:** Inspect generated vs. verified volume, verification success rate, delivery failures, and interactive daily volume trends across `7`, `30`, or `90` day windows.
- **Verifications:** Search and filter every challenge by **All**, **Pending**, **Verified**, **Expired**, or **Invalidated** with recipient address, attempt counters, resend counters, creation timestamp, and expiry time.
- **Deliveries:** Audit every outbound dispatch attempt without viewing PII. Filter or locate failures via `DEAD` status and read `lastError` directly to diagnose mail delivery rejections.

### Customizing email branding

Open **Branding** to tailor outbound verification emails for your users:

| Setting        | Validation rule         | Behaviour                                                                                 |
| -------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `Sender name`  | 1–100 characters        | Shown as the display sender in user inboxes; defaults to your organization name if blank. |
| `Logo URL`     | `https://` URL          | Square image (`64x64px` or larger recommended) rendered cleanly in the email header.      |
| `Brand colour` | 6-digit hex (`#RRGGBB`) | Applied to email accents and verification highlights; defaults cleanly when cleared.      |

Updates take effect immediately on the next generated or resent email.

### Team roles and API scopes

Console permissions map cleanly between human workspace roles and machine API key scopes:

| Console Role | Organizational permissions                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `OWNER`      | Full workspace control, including organization branding, projects (creation & deletion), API key management, and OTP/usage monitoring. |
| `ADMIN`      | Manage projects, issue/revoke API keys, configure branding, and inspect verifications/deliveries.                                      |
| `MEMBER`     | Issue/verify OTPs, read verification/delivery logs, and view usage summaries (no project or key administration).                       |

| Scope          | Authorized operations                                         |
| -------------- | ------------------------------------------------------------- |
| `otp:write`    | Generate, resend, and verify OTP challenges.                  |
| `otp:read`     | Read and list verifications and delivery attempt logs.        |
| `usage:read`   | Retrieve usage summaries and hourly/daily series metrics.     |
| `keys:manage`  | List, provision, and revoke organization API keys.            |
| `client:read`  | Read organization profile, branding, and project definitions. |
| `client:write` | Update organization email branding and manage projects.       |

Note that an API key created using `keys:manage` can only be granted scopes that the issuing session or calling key already possesses.

## Security and troubleshooting

### Production security checklist

- **Isolate secrets:** Store `CAUTH_API_KEY` solely in server secret management; never expose it in frontend bundles or mobile app builds.
- **Enforce least privilege:** Issue dedicated keys per microservice and environment—only billing or admin automation services should hold `keys:manage` or `client:write`, while auth endpoints should hold only `otp:write` (and `otp:read` if inspecting status).
- **Rotate periodically & revoke fast:** Assign `30d` or `90d` expiration windows to short-lived credentials and revoke compromised keys immediately in **API keys**.
- **Sanitize application logs:** Redact `Authorization`, `X-API-Key`, and user-submitted OTP codes from reverse-proxy and application logs.
- **Bind challenges to sessions:** Tie `verificationId` to server-managed user session state so one user cannot submit codes against another user's verification.

### Common troubleshooting scenarios

| Symptom or message                                                      | Probable cause                                                            | Resolution                                                                                                   |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `401 UNAUTHORIZED` (`A valid API key is required.`)                     | Key missing, misspelled, expired, or revoked in console                   | Confirm `Authorization: Bearer ...` header spelling and issue a fresh key if revoked or expired.             |
| `403 INSUFFICIENT_SCOPE` or `Not available for this key` in console     | Key lacks the required scope (`otp:read`, `usage:read`, etc.)             | Create a new key selecting the required scopes and update your service configuration.                        |
| `403 INVALID_ORIGIN` in console requests                                | Request origin mismatch on cookie-authenticated browser calls             | Access the console strictly from your canonical frontend origin without cross-origin proxy mismatches.       |
| `401 INVALID_CODE` (`0 attempts remaining.`) or `429 TOO_MANY_ATTEMPTS` | Five incorrect digits submitted against the challenge                     | Clear the session `verificationId`, prompt the user to request a fresh code, and call `/v1/otp/generate`.    |
| `410 VERIFICATION_EXPIRED`                                              | Five minutes elapsed since `generate` or last `resend`                    | Resends are blocked once expired; issue a brand-new challenge with `/v1/otp/generate`.                       |
| `429 RATE_LIMITED`                                                      | Cooldown (< 30s), max resends (> 3), or tenant/IP/recipient quota reached | Read `retry-after` seconds from the response header and disable retries until the cooldown completes.        |
| Recipient reports missing email while console shows `SENT`              | Outbound carrier accepted the message; filtered by recipient inbox        | Ask the recipient to check Spam/Junk or corporate quarantine; verify sender name/branding looks trustworthy. |
| Delivery shows `DEAD` in console **Deliveries**                         | Outbound provider rejected recipient address or bounced permanently       | Inspect `lastError` in the delivery row to resolve recipient address issues or domain deliverability blocks. |

For interactive endpoint schemas and live OpenAPI specifications, visit [https://commander-auth.vercel.app/docs](https://commander-auth.vercel.app/docs) ([OpenAPI JSON](https://commander-auth.vercel.app/docs/json)) or directly on the API host at [https://commander-auth.onrender.com/docs](https://commander-auth.onrender.com/docs).
