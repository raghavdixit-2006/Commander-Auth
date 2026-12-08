import type { ReactNode } from 'react';
import { LuArrowDown, LuArrowRight } from 'react-icons/lu';
import { SiteFooter, SiteHeader } from './SiteChrome.js';
import './landing.css';

interface LandingProps {
  signedIn: boolean;
}

/* --------------------------------------------------------------------------
   Hero exchange card
   -------------------------------------------------------------------------- */

function ApiCard() {
  return (
    <aside className="lp-api" aria-label="Example request and response">
      <div className="lp-api-bar">
        <span className="lp-api-method">POST</span>
        <code className="lp-api-path">/v1/otp/generate</code>
        <span className="lp-api-code">201</span>
      </div>

      <div className="lp-api-body">
        <p className="lp-api-label">Request</p>
        <pre className="lp-code">
          {'Authorization: Bearer cauth_live_9f2c…\nContent-Type: application/json\n\n'}
          {'{\n  "email": "ada@example.com"\n}'}
        </pre>

        <p className="lp-api-label">Response</p>
        <pre className="lp-code">
          {'{\n  "id": "otp_9f2c41b1",\n  "status": "PENDING",\n'}
          {'  "expiresAt": "2026-12-08T09:46:02Z"\n}'}
        </pre>
      </div>

      <div className="lp-api-foot">
        <span className="lp-api-dot" aria-hidden="true" />
        <span>Delivered via Brevo</span>
        <span className="lp-api-sep" aria-hidden="true">
          /
        </span>
        <span>318 ms</span>
        <span className="lp-api-attempt">attempt 1 of 5</span>
      </div>
    </aside>
  );
}

/* --------------------------------------------------------------------------
   Page sections
   -------------------------------------------------------------------------- */

const specs: ReadonlyArray<{ label: string; value: string }> = [
  { label: 'Code TTL', value: '300 seconds' },
  { label: 'Attempts', value: '5 per code' },
  { label: 'History', value: '30 days' },
  { label: 'Tenancy', value: 'Schema per org' },
];

interface StepProps {
  index: string;
  title: string;
  chip: string;
  children: ReactNode;
}

function Step({ index, title, chip, children }: StepProps) {
  return (
    <li className="lp-step" data-reveal>
      <span className="lp-step-index">{index}</span>
      <h3>{title}</h3>
      <p>{children}</p>
      <code className="lp-chip">{chip}</code>
    </li>
  );
}

const traceRows: ReadonlyArray<{
  time: string;
  step: string;
  detail: string;
  done: boolean;
}> = [
  { time: '09:41:02.118', step: 'Generate', detail: 'id otp_9f2c41b1 · expires in 5m', done: true },
  { time: '09:41:02.204', step: 'Outbox', detail: 'attempt 1 queued', done: true },
  { time: '09:41:02.522', step: 'Delivered', detail: 'Brevo · 318 ms', done: true },
  { time: '09:41:26.940', step: 'Verified', detail: 'attempt 1 of 5 · 4 remaining', done: true },
];

function TraceTable() {
  return (
    <div className="lp-trace" data-reveal>
      <div className="lp-trace-head">
        <span className="lp-trace-live" aria-hidden="true" />
        <span className="lp-trace-title">Example trace</span>
        <span className="lp-trace-meta">tenant_acme / project_web</span>
      </div>
      <ol className="lp-trace-list">
        {traceRows.map((row) => (
          <li className="lp-trace-row" key={row.time}>
            <span className="lp-trace-time">{row.time}</span>
            <span
              className={`lp-trace-dot${row.done ? ' lp-trace-dot--done' : ''}`}
              aria-hidden="true"
            />
            <span className="lp-trace-step">{row.step}</span>
            <span className="lp-trace-detail">{row.detail}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

type EventTone = 'done' | 'retry' | 'idle';

const deliveryEvents: ReadonlyArray<{ name: string; time: string; tone: EventTone }> = [
  { name: 'Delivered', time: '318 ms', tone: 'done' },
  { name: 'Retry 1 accepted', time: '2 s', tone: 'retry' },
  { name: 'Brevo timeout', time: '12 s', tone: 'idle' },
  { name: 'Code verified', time: '14 s', tone: 'done' },
  { name: 'Expiry sweep', time: '10 m', tone: 'idle' },
];

function EventTrail() {
  return (
    <ol className="lp-events" aria-label="Recent delivery events">
      {deliveryEvents.map((event) => (
        <li className="lp-event" key={event.name}>
          <span className={`lp-event-dot lp-event-dot--${event.tone}`} aria-hidden="true" />
          <span className="lp-event-name">{event.name}</span>
          <span className="lp-event-time">{event.time}</span>
        </li>
      ))}
    </ol>
  );
}

const guarantees: ReadonlyArray<{ index: string; title: string; copy: string }> = [
  {
    index: 'A',
    title: 'Isolation by schema',
    copy: "Each account gets its own PostgreSQL schema. One tenant's rows never enter another tenant's query.",
  },
  {
    index: 'B',
    title: 'Retries that back off',
    copy: 'A failed send waits five seconds, doubles up to five minutes, and keeps every attempt on record.',
  },
  {
    index: 'C',
    title: 'A 30-day audit trail',
    copy: 'Verifications and deliveries stay queryable for 30 days, then the worker sweeps them on schedule.',
  },
];

export function Landing({ signedIn }: LandingProps) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <div className="lp">
        <SiteHeader signedIn={signedIn} />

        <main id="main">
          <section className="lp-hero">
            <div className="lp-wrap lp-hero-grid">
              <div className="lp-hero-copy">
                <p className="lp-eyebrow">
                  <span className="lp-eyebrow-mark" aria-hidden="true" />
                  Self-hosted email verification
                </p>
                <h1 className="lp-h1">
                  <span>Email </span>
                  <span>verification, </span>
                  <span className="lp-h1-quiet">
                    as an API<span className="lp-period">.</span>
                  </span>
                </h1>
                <p className="lp-hero-sub">
                  Send a six-digit code, verify it, and inspect every delivery. Runs on your
                  Postgres and Redis, under your keys and your brand.
                </p>
                <div className="lp-hero-actions">
                  <a className="lp-btn" href="/signup">
                    Create account
                    <LuArrowRight className="lp-icon" aria-hidden="true" />
                  </a>
                  <a className="lp-link" href="#how">
                    See how it works
                    <LuArrowDown className="lp-icon" aria-hidden="true" />
                  </a>
                </div>

                <dl className="lp-specs">
                  {specs.map((spec) => (
                    <div className="lp-spec" key={spec.label}>
                      <dt>{spec.label}</dt>
                      <dd>{spec.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <ApiCard />
            </div>
          </section>

          <section className="lp-section lp-how" id="how">
            <div className="lp-wrap">
              <div className="lp-section-head">
                <p className="lp-label">
                  <span>01</span> Flow
                </p>
                <h2 className="lp-h2">Three calls. One clean flow.</h2>
                <div className="lp-section-lede">
                  <p>
                    The API creates the code. The worker sends the email. Your app verifies what the
                    user typed. Every step is recorded, retried, and scoped to one tenant.
                  </p>
                  <a className="lp-link" href="/dashboard/guide">
                    Read the integration guide
                    <LuArrowRight className="lp-icon" aria-hidden="true" />
                  </a>
                </div>
              </div>

              <ol className="lp-steps">
                <Step index="01" title="Generate" chip="POST /v1/otp/generate">
                  Send an email address. Commander Auth creates a six-digit code, hashes it, and
                  queues the message. The response carries a verification id and nothing secret.
                </Step>
                <Step index="02" title="Deliver" chip="worker + outbox">
                  The worker sends a branded email through Brevo, Resend, or a local Mailpit inbox.
                  Failures are retried and every provider attempt is kept.
                </Step>
                <Step index="03" title="Verify" chip="POST /v1/otp/verify">
                  Send the id and the code back. Wrong guesses are counted and limited, codes
                  expire, and the result is recorded against the tenant.
                </Step>
              </ol>

              <TraceTable />
            </div>
          </section>

          <section className="lp-section lp-platform" id="platform">
            <div className="lp-wrap">
              <div className="lp-section-head">
                <p className="lp-label">
                  <span>02</span> Platform
                </p>
                <h2 className="lp-h2">Built like infrastructure. Ready for production.</h2>
                <div className="lp-section-lede">
                  <p>
                    Tenant isolation, scoped keys, delivery retries, and a full audit trail. No
                    hidden state in the browser.
                  </p>
                </div>
              </div>

              <div className="lp-cards">
                <article className="lp-card" data-reveal>
                  <h3 className="lp-card-title">Keys that open one door.</h3>
                  <p className="lp-card-copy">
                    Grant only the scopes a service needs. Secrets are shown once, stored hashed,
                    and revocable the moment one leaks.
                  </p>
                  <pre className="lp-code lp-code--dark">
                    {`$ curl -X POST /v1/otp/generate \\
  -H "Authorization: Bearer cauth_live_…" \\
  -d '{"email": "ada@example.com"}'

{ "id": "otp_9f2c41b1", "status": "PENDING" }`}
                  </pre>
                  <div className="lp-scopes">
                    {['otp:write', 'otp:read', 'usage:read'].map((scope) => (
                      <span className="lp-scope" key={scope}>
                        {scope}
                      </span>
                    ))}
                  </div>
                </article>

                <article className="lp-card" data-reveal>
                  <h3 className="lp-card-title">Every delivery leaves a trail.</h3>
                  <p className="lp-card-copy">
                    See each provider attempt, response, and retry without opening a log file.
                  </p>
                  <EventTrail />
                </article>
              </div>

              <div className="lp-guarantees" data-reveal>
                {guarantees.map((item) => (
                  <div className="lp-guarantee" key={item.index}>
                    <span className="lp-guarantee-index">{item.index}</span>
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="lp-section lp-cta">
            <div className="lp-wrap">
              <p className="lp-label">
                <span>03</span> Start
              </p>
              <div className="lp-cta-grid" data-reveal>
                <h2 className="lp-cta-title">Add email verification this afternoon.</h2>
                <div className="lp-cta-copy">
                  <p>
                    Create an account, make a project, and copy a key. Your first code is minutes
                    away.
                  </p>
                  <a className="lp-btn" href="/signup">
                    Create account
                    <LuArrowRight className="lp-icon" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>

      <SiteFooter className="lp-footer" />
    </>
  );
}
