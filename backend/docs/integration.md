# Integrate Commander Auth

This page shows exact, copy-paste code for adding email OTP to a service. Pick
your framework:

- [Express (Node.js)](#express-nodejs)
- [Next.js App Router](#nextjs-app-router)
- [FastAPI (Python)](#fastapi-python)

Every recipe does the same four things:

1. Send a code with `POST /v1/otp/generate`.
2. Keep the returned `verificationId` on the server, tied to the user's session.
3. Check the code with `POST /v1/otp/verify`.
4. Offer a resend with `POST /v1/otp/resend`.

The API key must stay on the server. Never ship it to a browser or a mobile app.

Your server calls the **backend** public URL. People use the **frontend** URL
for the site, console, and guide; the frontend proxies `/v1` to the backend.
The two hosts can differ. A key created in the console works against the backend
URL.

## Before you start

You need:

| Thing                    | Where to get it                                                                   |
| ------------------------ | --------------------------------------------------------------------------------- |
| API host                 | Your Commander Auth API URL, for example `https://commander-auth-api.botkeep.app` |
| API key                  | Console → **API keys** → **Create key**. Use `otp:write` and `otp:read`           |
| Node 18+ or Python 3.10+ | The recipes use the built-in HTTP client                                          |

Set two environment variables on the server:

```
CAUTH_API_URL=https://your-commander-auth-host
CAUTH_API_KEY=cauth_live_...
```

The user guide in the frontend package covers account, project, and key
creation step by step. The full API reference is at `/docs`.

## The wire contract

These are the exact shapes the recipes rely on. Do not invent fields.

| Call                            | Body                                                  | Success              |
| ------------------------------- | ----------------------------------------------------- | -------------------- |
| `POST /v1/otp/generate`         | `{ "email": "...", "metadata": { "userId": "..." } }` | `201` + verification |
| `POST /v1/otp/verify`           | `{ "verificationId": "...", "code": "123456" }`       | `200` + verification |
| `POST /v1/otp/resend`           | `{ "verificationId": "..." }`                         | `200` + verification |
| `GET /v1/otp/verifications/:id` | —                                                     | `200` + verification |

A verification looks like this:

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

The verify response also has `attemptsRemaining`.

Errors are RFC 9457 problem documents. Branch on `code`, never on `detail`
text, because `detail` changes with the number of tries left.

| Status | Code                      | Meaning                             |
| ------ | ------------------------- | ----------------------------------- |
| `400`  | `VALIDATION_ERROR`        | A field is missing or malformed     |
| `401`  | `INVALID_CODE`            | The user typed the wrong code       |
| `409`  | `VERIFICATION_NOT_ACTIVE` | The code is used up                 |
| `410`  | `VERIFICATION_EXPIRED`    | The 5-minute window closed          |
| `429`  | `RATE_LIMITED`            | A limit was hit; read `retry-after` |
| `429`  | `TOO_MANY_ATTEMPTS`       | Every try was used                  |

## Express (Node.js)

Install the session middleware if the app does not have one:

```powershell
npm install express express-session
```

### 1. The OTP client

Save this as `otp-client.js`. It is server-only.

```js
// otp-client.js — server-side only.
const BASE = process.env.CAUTH_API_URL ?? 'http://127.0.0.1:8080';
const KEY = process.env.CAUTH_API_KEY;

if (!KEY) {
  throw new Error('CAUTH_API_KEY is not set');
}

export class OtpError extends Error {
  constructor(payload, status, retryAfter) {
    super(payload.detail ?? `Commander Auth responded ${status}`);
    this.code = payload.code ?? 'UNKNOWN';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function call(path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new OtpError(payload, response.status, response.headers.get('retry-after'));
  }

  return payload;
}

export const sendOtp = (email, metadata) =>
  call('/v1/otp/generate', metadata ? { email, metadata } : { email });

export const verifyOtp = (verificationId, code) => call('/v1/otp/verify', { verificationId, code });

export const resendOtp = (verificationId) => call('/v1/otp/resend', { verificationId });
```

### 2. The routes

```js
// server.js
import express from 'express';
import session from 'express-session';
import { resendOtp, sendOtp, verifyOtp } from './otp-client.js';

const app = express();
app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: process.env.NODE_ENV === 'production' },
  }),
);

// Step 1: send a code.
app.post('/api/auth/send-code', async (request, response) => {
  const { email } = request.body;

  if (typeof email !== 'string' || email.length > 254) {
    return response
      .status(400)
      .json({ error: 'VALIDATION_ERROR', message: 'Enter an email address.' });
  }

  try {
    const verification = await sendOtp(email);

    // Bind the verification to this session. One user cannot check another
    // user's code because the id never leaves the server.
    request.session.otpId = verification.id;
    request.session.otpEmail = email;

    return response.status(201).json({ expiresAt: verification.expiresAt });
  } catch (error) {
    return handleOtpError(error, response);
  }
});

// Step 2: check the code.
app.post('/api/auth/verify-code', async (request, response) => {
  const { code } = request.body;
  const verificationId = request.session.otpId;

  if (!verificationId) {
    return response.status(409).json({ error: 'NO_ACTIVE_CODE', message: 'Send a code first.' });
  }

  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return response
      .status(400)
      .json({ error: 'VALIDATION_ERROR', message: 'Enter the 6-digit code.' });
  }

  try {
    await verifyOtp(verificationId, code);

    // Only now mark the address as verified in your own database.
    const email = request.session.otpEmail;
    // await db.users.update({ email }, { emailVerified: true });

    request.session.otpId = undefined;
    request.session.otpEmail = undefined;

    return response.json({ ok: true });
  } catch (error) {
    return handleOtpError(error, response);
  }
});

// Step 3: resend.
app.post('/api/auth/resend-code', async (request, response) => {
  const verificationId = request.session.otpId;

  if (!verificationId) {
    return response.status(409).json({ error: 'NO_ACTIVE_CODE', message: 'Send a code first.' });
  }

  try {
    const verification = await resendOtp(verificationId);
    return response.json({ expiresAt: verification.expiresAt });
  } catch (error) {
    return handleOtpError(error, response);
  }
});

function handleOtpError(error, response) {
  // 401 INVALID_CODE is a user mistake, so send 400 to your own client.
  if (error.code === 'INVALID_CODE') {
    return response.status(400).json({ error: 'INVALID_CODE', message: error.message });
  }

  if (error.code === 'RATE_LIMITED' && error.retryAfter) {
    return response
      .status(429)
      .set('retry-after', error.retryAfter)
      .json({ error: 'RATE_LIMITED', message: 'Too many requests. Try again shortly.' });
  }

  if (error.code === 'VERIFICATION_EXPIRED' || error.code === 'VERIFICATION_NOT_ACTIVE') {
    return response
      .status(410)
      .json({ error: error.code, message: 'That code is no longer valid.' });
  }

  console.error('Commander Auth error', error.code, error.status);
  return response
    .status(502)
    .json({ error: 'OTP_UNAVAILABLE', message: 'Could not reach the code service.' });
}
```

### 3. Why the session matters

`request.session.otpId` is the link between the email address and the code. If
you instead let the browser send `verificationId` back, one user could try codes
for another user's address. Keep it on the server.

If your app is stateless (for example, a signed JWT), put the verification id
in the token or in a short-lived server-side record. Do not put it in a hidden
form field without signing it.

## Next.js App Router

The example uses route handlers, so the key stays on the server. It stores the
pending verification in an httpOnly cookie. Swap that for your database or
session store if you already have one.

### 1. The OTP client

Save this as `lib/otp.ts`. It uses only `fetch`, so no dependency is needed.

```ts
// lib/otp.ts — server-only. Never import this from a client component.
const BASE = process.env.CAUTH_API_URL ?? 'http://127.0.0.1:8080';
const KEY = process.env.CAUTH_API_KEY;

if (!KEY) {
  throw new Error('CAUTH_API_KEY is not set');
}

export interface Verification {
  id: string;
  status: 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'INVALIDATED';
  attempts: number;
  maxAttempts: number;
  resendCount: number;
  expiresAt: string;
  verifiedAt: string | null;
  createdAt: string;
  attemptsRemaining?: number;
}

export class OtpError extends Error {
  code: string;
  status: number;
  retryAfter: string | null;

  constructor(
    payload: { detail?: string; code?: string },
    status: number,
    retryAfter: string | null,
  ) {
    super(payload.detail ?? `Commander Auth responded ${status}`);
    this.code = payload.code ?? 'UNKNOWN';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function call(path: string, body: unknown): Promise<Verification> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new OtpError(payload, response.status, response.headers.get('retry-after'));
  }

  return payload as Verification;
}

export const sendOtp = (email: string) => call('/v1/otp/generate', { email });
export const verifyOtp = (verificationId: string, code: string) =>
  call('/v1/otp/verify', { verificationId, code });
export const resendOtp = (verificationId: string) => call('/v1/otp/resend', { verificationId });
```

### 2. Send a code

`app/api/auth/send-code/route.ts`:

```ts
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { OtpError, sendOtp } from '@/lib/otp';

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const email = body?.email;

  if (typeof email !== 'string' || email.length > 254) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Enter an email address.' },
      { status: 400 },
    );
  }

  try {
    const verification = await sendOtp(email);
    const jar = await cookies();

    jar.set('otp_id', verification.id, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60,
    });
    jar.set('otp_email', email, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60,
    });

    return NextResponse.json({ expiresAt: verification.expiresAt }, { status: 201 });
  } catch (error) {
    return otpErrorResponse(error);
  }
}

function otpErrorResponse(error: unknown) {
  if (error instanceof OtpError) {
    if (error.code === 'INVALID_CODE') {
      return NextResponse.json({ error: error.code, message: error.message }, { status: 400 });
    }

    if (error.code === 'RATE_LIMITED') {
      return NextResponse.json(
        { error: error.code, message: 'Too many requests. Try again shortly.' },
        {
          status: 429,
          headers: error.retryAfter ? { 'retry-after': error.retryAfter } : undefined,
        },
      );
    }

    if (error.code === 'VERIFICATION_EXPIRED' || error.code === 'VERIFICATION_NOT_ACTIVE') {
      return NextResponse.json(
        { error: error.code, message: 'That code is no longer valid.' },
        { status: 410 },
      );
    }
  }

  console.error('Commander Auth request failed', error);
  return NextResponse.json(
    { error: 'OTP_UNAVAILABLE', message: 'Could not reach the code service.' },
    { status: 502 },
  );
}
```

### 3. Check the code

`app/api/auth/verify-code/route.ts`:

```ts
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { OtpError, verifyOtp } from '@/lib/otp';

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const code = body?.code;
  const jar = await cookies();
  const verificationId = jar.get('otp_id')?.value;

  if (!verificationId) {
    return NextResponse.json(
      { error: 'NO_ACTIVE_CODE', message: 'Send a code first.' },
      { status: 409 },
    );
  }

  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'Enter the 6-digit code.' },
      { status: 400 },
    );
  }

  try {
    await verifyOtp(verificationId, code);

    // Mark the address as verified in your own database here.
    const email = jar.get('otp_email')?.value;
    // await db.user.update({ where: { email }, data: { emailVerified: true } });

    jar.delete('otp_id');
    jar.delete('otp_email');

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof OtpError && error.code === 'INVALID_CODE') {
      return NextResponse.json({ error: error.code, message: error.message }, { status: 400 });
    }

    if (error instanceof OtpError && error.code === 'RATE_LIMITED') {
      return NextResponse.json(
        { error: error.code, message: 'Too many requests.' },
        {
          status: 429,
          headers: error.retryAfter ? { 'retry-after': error.retryAfter } : undefined,
        },
      );
    }

    return NextResponse.json(
      { error: 'OTP_UNAVAILABLE', message: 'Could not reach the code service.' },
      { status: 502 },
    );
  }
}
```

### 4. A small form

This is a client component. It only talks to your own routes.

```tsx
'use client';

import { useState } from 'react';

export function EmailCodeForm() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [message, setMessage] = useState('');

  async function sendCode(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');

    const response = await fetch('/api/auth/send-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const body = await response.json();

    if (!response.ok) {
      setMessage(body.message ?? 'Could not send the code.');
      return;
    }

    setStep('code');
  }

  async function checkCode(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');

    const response = await fetch('/api/auth/verify-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const body = await response.json();

    if (!response.ok) {
      setMessage(body.message ?? 'Could not check the code.');
      return;
    }

    setStep('done');
  }

  if (step === 'done') {
    return <p>Email verified.</p>;
  }

  if (step === 'email') {
    return (
      <form onSubmit={sendCode}>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <button type="submit">Send code</button>
        {message && <p role="alert">{message}</p>}
      </form>
    );
  }

  return (
    <form onSubmit={checkCode}>
      <input
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        required
      />
      <button type="submit">Verify</button>
      {message && <p role="alert">{message}</p>}
    </form>
  );
}
```

### 5. Next.js gotchas

- Add `CAUTH_API_URL` and `CAUTH_API_KEY` to `.env.local` for development and
  to your host's environment settings for production.
- Do not prefix them with `NEXT_PUBLIC_`. That would ship them to the browser.
- Route handlers are server code. A `'use client'` file must never import
  `lib/otp.ts`.

## FastAPI (Python)

Install FastAPI and Uvicorn if needed:

```powershell
pip install fastapi uvicorn[standard]
```

The example uses `httpx`, which comes with FastAPI's test client. Install it if
it is missing:

```powershell
pip install httpx
```

### 1. The OTP client

Save this as `otp_client.py`.

```python
# otp_client.py — server-side only.
import os
from typing import Any

import httpx

BASE = os.environ.get("CAUTH_API_URL", "http://127.0.0.1:8080")
KEY = os.environ.get("CAUTH_API_KEY")

if not KEY:
    raise RuntimeError("CAUTH_API_KEY is not set")


class OtpError(Exception):
    def __init__(self, code: str, message: str, status: int, retry_after: str | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.retry_after = retry_after


async def _call(path: str, body: dict[str, Any]) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.post(
            f"{BASE}{path}",
            headers={"Authorization": f"Bearer {KEY}"},
            json=body,
        )

    try:
        payload = response.json()
    except ValueError:
        payload = {}

    if response.status_code >= 400:
        raise OtpError(
            code=payload.get("code", "UNKNOWN"),
            message=payload.get("detail", f"Commander Auth responded {response.status_code}"),
            status=response.status_code,
            retry_after=response.headers.get("retry-after"),
        )

    return payload


async def send_otp(email: str) -> dict[str, Any]:
    return await _call("/v1/otp/generate", {"email": email})


async def verify_otp(verification_id: str, code: str) -> dict[str, Any]:
    return await _call("/v1/otp/verify", {"verificationId": verification_id, "code": code})


async def resend_otp(verification_id: str) -> dict[str, Any]:
    return await _call("/v1/otp/resend", {"verificationId": verification_id})
```

### 2. The routes

```python
# main.py
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field

from otp_client import OtpError, resend_otp, send_otp, verify_otp

app = FastAPI()


class SendCodeBody(BaseModel):
    email: EmailStr


class VerifyCodeBody(BaseModel):
    code: str = Field(pattern=r"^\d{6}$")


@app.post("/api/auth/send-code", status_code=201)
async def send_code(body: SendCodeBody, request: Request):
    try:
        verification = await send_otp(body.email)
    except OtpError as error:
        raise otp_http_error(error) from error

    # Bind the id to this user's session. The browser never sees it.
    request.session["otp_id"] = verification["id"]
    request.session["otp_email"] = body.email

    return {"expiresAt": verification["expiresAt"]}


@app.post("/api/auth/verify-code")
async def verify_code(body: VerifyCodeBody, request: Request):
    verification_id = request.session.get("otp_id")

    if not verification_id:
        raise HTTPException(status_code=409, detail="Send a code first.")

    try:
        await verify_otp(verification_id, body.code)
    except OtpError as error:
        raise otp_http_error(error) from error

    # Mark the address as verified in your own database here.
    email = request.session.get("otp_email")
    # await db.users.update({"email": email}, {"$set": {"email_verified": True}})

    request.session.pop("otp_id", None)
    request.session.pop("otp_email", None)

    return {"ok": True}


@app.post("/api/auth/resend-code")
async def resend_code(request: Request):
    verification_id = request.session.get("otp_id")

    if not verification_id:
        raise HTTPException(status_code=409, detail="Send a code first.")

    try:
        verification = await resend_otp(verification_id)
    except OtpError as error:
        raise otp_http_error(error) from error

    return {"expiresAt": verification["expiresAt"]}


def otp_http_error(error: OtpError) -> HTTPException:
    if error.code == "INVALID_CODE":
        # A wrong code is a user mistake, so send 400 to your own client.
        return HTTPException(status_code=400, detail=str(error))

    if error.code == "RATE_LIMITED":
        headers = {"retry-after": error.retry_after} if error.retry_after else None
        return HTTPException(status_code=429, detail="Too many requests.", headers=headers)

    if error.code in {"VERIFICATION_EXPIRED", "VERIFICATION_NOT_ACTIVE"}:
        return HTTPException(status_code=410, detail="That code is no longer valid.")

    return HTTPException(status_code=502, detail="Could not reach the code service.")
```

### 3. Session middleware

`request.session` needs middleware. Add one of these:

- `starlette.middleware.sessions.SessionMiddleware` with a secret key for a
  simple signed cookie.
- `fastapi-sessions` or Redis-backed sessions if you need server-side storage.

With Starlette's built-in middleware:

```python
import os

from starlette.middleware.sessions import SessionMiddleware

app.add_middleware(SessionMiddleware, secret_key=os.environ["SESSION_SECRET"], https_only=True)
```

Use `https_only=False` only for local development over plain HTTP.

### 4. FastAPI gotchas

- `EmailStr` needs `email-validator`. Install it with
  `pip install "pydantic[email]"`.
- Keep `otp_client.py` out of any code path that returns data to the browser.

## Common rules for every framework

### One key per environment

Create a separate key for local, staging, and production. A leaked staging key
then cannot touch production data.

### Use an idempotency key

`generate` and `resend` accept an `Idempotency-Key` header. It stops a retry
from creating a second code:

```js
headers['idempotency-key'] = `signup-${userId}-${attemptId}`;
```

Rules:

- 8–128 characters from `A–Z a–z 0–9 . _ : -`.
- Same key and same body within 24 hours returns the original response.
- Same key with a different body returns `409 IDEMPOTENCY_KEY_REUSED`.

Use one key per signup attempt, not one per user forever.

### Resend behaviour

- The first resend is allowed after 30 seconds.
- A verification allows 3 resends.
- Each resend replaces the code. Only the newest code works.
- The attempt counter resets and the 5-minute clock restarts.

Show a 30-second countdown in the UI, then enable the button. Disable it again
after 3 resends and ask the user to start over.

### Do not trust the browser

| Bad                                | Why                                    |
| ---------------------------------- | -------------------------------------- |
| `NEXT_PUBLIC_CAUTH_API_KEY`        | The key is in the JavaScript bundle    |
| Key in a mobile app                | Anyone can extract it from the package |
| `verificationId` in a hidden field | Another user can submit it             |
| Code written to logs               | Logs are copied, shipped, and kept     |

### Testing without real email

Locally, Commander Auth uses Mailpit. Open `http://localhost:8025`, find the newest
message, and read the six digits. No email leaves your machine.

In production, check the console's **Deliveries** page. `SENT` means the email
provider accepted the message. `DEAD` means every retry failed; read
`lastError` for the reason.

### What to test

1. Send a code, read it, verify it. Expect success.
2. Send a code and enter a wrong one. Expect `INVALID_CODE` and a tries-left
   message.
3. Wait past the expiry and verify. Expect `VERIFICATION_EXPIRED`.
4. Resend twice quickly. Expect `429 RATE_LIMITED` with `retry-after`.
5. Verify the same code twice. Expect success with
   `attemptsRemaining: 0`, not an error.
6. Send two codes to the same address. The older one must stop working.

## Related pages

- [Frontend user guide](../../frontend/src/content/user-guide.md) — the console
  and API walkthrough.
- [Architecture](architecture.md) — how the modules and the delivery pipeline fit.
- [Deployment](deployment.md) — configuration and the production runbook.
- [Deploy on Botkeep](deployment-botkeep.md) — the three-workload setup.
