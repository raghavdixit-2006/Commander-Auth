# Architecture

Commander Auth is a multi-tenant email OTP-as-a-Service backend. Tenants (clients)
integrate over REST, authenticate with API keys, and never see the OTP codes
their users receive.

## Shape

A **modular monolith**: one codebase, one database, two process types built
from the same source. This package is the backend. The React site, console, and
guide are a separate package in [`../../frontend`](../../frontend); they call the
API over HTTP and share no code or database access.

| Process | Entry point     | Responsibility                                                    |
| ------- | --------------- | ----------------------------------------------------------------- |
| API     | `src/server.ts` | HTTP, authentication, OTP lifecycle, outbox writes, usage writes  |
| Worker  | `src/worker.ts` | Outbox handoff, email rendering, provider calls, provider retries |

Both processes share PostgreSQL and Redis. The API and worker are deployed
separately so an email-provider outage cannot consume API capacity, and either
can be scaled horizontally.

Why not microservices: there is no fan-out requirement that justifies a broker.
The only genuinely asynchronous boundary is the email provider, and a
transactional outbox covers it without introducing another moving part. The
notification module is the extraction seam if that changes.

## Modules

Each module owns one PostgreSQL schema and its public surface is
`modules/<name>/index.ts`.

| Module         | Owns                                                    | Schema                                |
| -------------- | ------------------------------------------------------- | ------------------------------------- |
| `app_auth`     | API key issuance, HMAC hashing, scopes, revocation      | `app_auth.api_keys`                   |
| `clients`      | Tenant profile, status, branding                        | `clients.clients`                     |
| `otp`          | Verification lifecycle, Redis challenges, outbox        | `otp.verifications`, `otp.otp_outbox` |
| `notification` | Email deliveries, provider adapters, templates, retries | `notification.email_deliveries`       |
| `usage`        | Append-only event log and tenant-scoped counts          | `usage.events`                        |

Shared contracts live in `platform/`:

- `auth-context.ts` — scopes, `AuthenticatedClient`, `AuthGuard`
- `delivery.ts` — `OutboxHandoff`, `DeliveryPayload`, `ClaimedOutboxDelivery`
- `usage.ts` — event vocabulary, `UsageRecorder`
- `errors.ts` — `AppError` and the RFC 9457 error handler
- `config.ts` — the full validated environment

### Dependency rules

```
platform      <- everything
clients       -> platform
auth          -> platform          (tenant status injected at composition)
notification  -> platform          (branding injected at composition)
otp           -> platform
usage         -> platform
server/worker -> every module's index.ts
```

1. A module may import `platform/**` and another module's `index.ts`.
2. A module must never import another module's `internal/**`. Biome enforces
   this with `noRestrictedImports` (tests are exempt).
3. No cross-module table access, joins, or foreign keys.
4. The dependency graph stays acyclic.

The composition root (`src/server.ts`, `src/worker.ts`) performs all
cross-module wiring: auth gets a tenant-status lookup, notification gets a
branding lookup, and the worker gets `otp.handoff`. This is what lets
notification depend on the outbox contract instead of the OTP module.

## Data ownership

One Postgres schema per module. Identifiers from other modules are stored as
plain values (`client_id`, `verification_id`, `outbox_id`), never as foreign
keys. This keeps modules independently extractable and makes cross-module
queries impossible by construction.

## OTP lifecycle

1. **Generate** — validate input, apply atomic Redis rate limits, create the
   Redis challenge (HMAC of the code, attempt counter, TTL), then commit the
   verification row and its outbox row in one Postgres transaction. If the
   transaction fails, the Redis challenge is removed.
2. **Deliver** — the worker claims the outbox row, copies the encrypted payload
   into `notification.email_deliveries`, marks the handoff complete, then sends
   the email through the configured provider.
3. **Verify** — an atomic Lua script compares the HMAC, consumes the challenge
   on success, and counts failures. A successful verify marks the durable row
   `VERIFIED` and supersedes any still-queued email.
4. **Resend** — rotates the code inside the same verification, resets attempts,
   restarts the TTL, increments `resend_count`, and supersedes the previous
   pending/claimed outbox row.

The plaintext code exists only in memory, in the email, and inside the
AES-256-GCM outbox ciphertext. It is never stored in Postgres or Redis in
plaintext and is never returned by an HTTP route.

## Delivery pipeline

The worker runs two independently retrying stages:

1. **Handoff** — `FOR UPDATE SKIP LOCKED` claim with a lease. The delivery row
   is idempotent on `outbox_id`, so a crash between claim and completion cannot
   duplicate an email. Failures here are infrastructure failures and retry
   quickly.
2. **Send** — provider call with exponential backoff up to a maximum attempt
   count, after which the delivery is `DEAD`. Failures here never burn handoff
   attempts.

Splitting the stages means a Resend outage does not delay new handoffs, and a
database hiccup does not consume provider attempts.

## Failure semantics

| Situation                                 | Result                                                 |
| ----------------------------------------- | ------------------------------------------------------ |
| API crashes after committing verification | Outbox row is still delivered by the worker            |
| Worker crashes after claiming             | Lease expires; another worker reclaims the row         |
| Worker crashes after sending, before ack  | Row is reclaimed and may be sent again (at-least-once) |
| Code verified or rotated before send      | Delivery is `SUPERSEDED` and never sent                |
| Provider rejects after max attempts       | Delivery is `DEAD` with `last_error`                   |
| Usage insert fails                        | OTP/delivery still succeeds (fail-open)                |
| Undecryptable outbox payload              | Row is dead-lettered instead of blocking the queue     |

Email delivery is therefore **at-least-once** in the narrow crash window
between the provider call and the acknowledgement. Codes are short-lived,
which bounds the impact.

## Security model

- API keys: `cauth_<live|test>_<public id>_<secret>`; only
  HMAC-SHA256(pepper, secret) is stored.
- Authentication failures are indistinguishable (`401 UNAUTHORIZED`) to avoid
  key enumeration. Suspended tenants get `403 CLIENT_SUSPENDED`.
- Tenant isolation is enforced in every repository query by `client_id`, not by
  trusting a path parameter.
- Outbox payloads are encrypted at rest; logs redact authorization headers,
  cookies, and email/payload fields.
- Cookie-authenticated writes check the `Origin` header against
  `TRUSTED_ORIGINS`, so a frontend proxy can sit on a different origin without
  opening the API to cross-site writes. API-key requests do not use cookies and
  are not part of that check.
- HTTP responses carry `nosniff`, `DENY` framing, `no-referrer`, and
  `no-store`; request body size and request duration are bounded.

## Evolution

The likely next seams, in order:

1. Extract notification into its own deployable if email volume or provider
   fan-out demands it. Its input is already a leased outbox contract.
2. Extend the `otp.idempotency_keys` pattern to future write endpoints.
