import { type ReactNode, useState } from 'react';
import {
  LuArrowRight,
  LuCheck,
  LuDatabase,
  LuKeyRound,
  LuLock,
  LuMail,
  LuRefreshCw,
  LuShieldCheck,
  LuTerminal,
  LuTriangleAlert,
} from 'react-icons/lu';
import { SiteFooter, SiteHeader } from './SiteChrome.js';

interface LandingProps {
  signedIn: boolean;
}

type CodeLang = 'curl' | 'ts' | 'python';

interface WorkbenchSnippet {
  id: CodeLang;
  label: string;
  render: () => ReactNode;
}

const DEFAULT_SNIPPET: WorkbenchSnippet = {
  id: 'curl',
  label: 'cURL',
  render: () => (
    <code>
      <span className="t-dim">$</span> curl -X POST https://api.example.com/v1/otp/generate \
      {'\n  '}
      -H <span className="t-str">"Authorization: Bearer cauth_live_9f2c..."</span> \{'\n  '}-H{' '}
      <span className="t-str">"Content-Type: application/json"</span> \{'\n  '}-d{' '}
      <span className="t-str">
        {'\'{"email":"ada@example.com","metadata":{"flow":"signup"}}\''}
      </span>
    </code>
  ),
};

const WORKBENCH_SNIPPETS: WorkbenchSnippet[] = [
  DEFAULT_SNIPPET,
  {
    id: 'ts',
    label: 'TypeScript',
    render: () => (
      <code>
        <span className="t-dim">const</span> res = <span className="t-dim">await</span> fetch(
        <span className="t-str">'https://api.example.com/v1/otp/generate'</span>, {'{\n  '}
        method: <span className="t-str">'POST'</span>,{'\n  '}
        headers: {'{\n    '}
        authorization:{' '}
        <span className="t-str">
          {'`Bearer $'}
          {'{process.env.CAUTH_KEY}`'}
        </span>
        ,{'\n    '}
        <span className="t-str">'content-type'</span>:{' '}
        <span className="t-str">'application/json'</span>,{'\n  },\n  '}
        body: JSON.stringify({'{ email: '}
        <span className="t-str">'ada@example.com'</span>
        {' }'}),
        {'\n});'}
      </code>
    ),
  },
  {
    id: 'python',
    label: 'Python',
    render: () => (
      <code>
        res = httpx.post({'\n  '}
        <span className="t-str">'https://api.example.com/v1/otp/generate'</span>,{'\n  '}
        headers={'{'}
        <span className="t-str">'Authorization'</span>:{' '}
        <span className="t-str">'Bearer cauth_live_9f2c...'</span>
        {'}'},{'\n  '}
        json={'{'}
        <span className="t-str">'email'</span>: <span className="t-str">'ada@example.com'</span>
        {'}'},{'\n'})
      </code>
    ),
  },
];

/* --------------------------------------------------------------------------
   Hero interactive workbench (API request + rendered email preview)
   -------------------------------------------------------------------------- */

function OtpWorkbench() {
  const [lang, setLang] = useState<CodeLang>('curl');
  const activeSnippet = WORKBENCH_SNIPPETS.find((item) => item.id === lang) ?? DEFAULT_SNIPPET;

  return (
    <article className="workbench-shell" aria-label="Interactive API request and email preview">
      <div className="workbench-core">
        <div className="workbench-head">
          <div className="workbench-endpoint">
            <span className="http-method">POST</span>
            <span className="http-path">/v1/otp/generate</span>
          </div>
          <div className="workbench-tabs" role="tablist" aria-label="Request snippet language">
            {WORKBENCH_SNIPPETS.map((item) => {
              const isSelected = item.id === lang;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`workbench-tab${isSelected ? ' is-active' : ''}`}
                  onClick={() => setLang(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <pre className="workbench-code">{activeSnippet.render()}</pre>

        <div className="workbench-response">
          <span className="status-badge status-badge--ok">
            <LuCheck aria-hidden="true" />
            <span>201 PENDING</span>
          </span>
          <span className="response-meta">
            ver_01j9f8e2c4a0 · expires 300s · hashed with SHA-256
          </span>
        </div>

        <div className="workbench-email">
          <div className="email-envelope">
            <span>From: Acme Auth &lt;auth@acme.dev&gt;</span>
            <span className="delivery-tag">
              <i className="delivery-dot" aria-hidden="true" />
              Delivered · 118 ms
            </span>
          </div>
          <div className="email-sheet">
            <p className="email-subject">482913 is your Acme verification code</p>
            <div className="email-otp-box">
              <span className="email-otp-digits">482 913</span>
              <span className="email-otp-ttl">Valid for 5 minutes · Single use</span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

/* --------------------------------------------------------------------------
   How it works & delivery trace
   -------------------------------------------------------------------------- */

interface StepProps {
  index: string;
  title: string;
  chip: string;
  children: ReactNode;
}

function Step({ index, title, chip, children }: StepProps) {
  return (
    <li className="flow-step" data-reveal>
      <div className="flow-step-num" aria-hidden="true">
        {index}
      </div>
      <div className="flow-step-body">
        <div className="flow-step-head">
          <h3>{title}</h3>
          <code className="endpoint-chip">{chip}</code>
        </div>
        <p>{children}</p>
      </div>
    </li>
  );
}

const traceEvents = [
  {
    status: '201',
    state: 'PENDING',
    note: 'Code hashed, stored in Redis + outbox',
    time: '00:00.00',
  },
  {
    status: 'SMTP',
    state: 'SENDING',
    note: 'Worker picked up queued delivery job',
    time: '00:00.04',
  },
  {
    status: '202',
    state: 'SENT',
    note: 'Provider accepted payload for delivery',
    time: '00:00.16',
  },
  {
    status: '200',
    state: 'VERIFIED',
    note: 'Match recorded · key usage incremented',
    time: '00:18.42',
    final: true,
  },
];

function FlowTrace() {
  return (
    <section className="trace-panel" data-reveal aria-label="Lifecycle state progression">
      <div className="trace-header">
        <span className="trace-title">Verification lifecycle trace</span>
        <span className="trace-id">id: 9f2c8b04-7d3e</span>
      </div>
      <ol className="trace-list">
        {traceEvents.map((event) => (
          <li key={event.state} className={`trace-row${event.final ? ' is-final' : ''}`}>
            <span className="trace-time">{event.time}</span>
            <span className="trace-state">{event.state}</span>
            <span className="trace-status">{event.status}</span>
            <span className="trace-note">{event.note}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* --------------------------------------------------------------------------
   Platform architecture blocks
   -------------------------------------------------------------------------- */

interface DeliveryRow {
  tone: 'ok' | 'warn';
  recipient: string;
  detail: string;
  latency: string;
}

const deliveryFeed: DeliveryRow[] = [
  { tone: 'ok', recipient: 'ada@example.com', detail: '202 Accepted · Brevo', latency: '118 ms' },
  {
    tone: 'warn',
    recipient: 'linus@kernel.org',
    detail: '421 Deferred · Retry +15s',
    latency: 'retry 1/3',
  },
  { tone: 'ok', recipient: 'grace@hopper.org', detail: '200 Verified · Match', latency: '44 ms' },
  { tone: 'ok', recipient: 'ken@bell.dev', detail: '202 Accepted · Brevo', latency: '132 ms' },
];

function DeliveryAuditCard() {
  return (
    <article className="arch-card" data-reveal>
      <div className="arch-card-head">
        <LuMail className="arch-icon" aria-hidden="true" />
        <div>
          <h3>Every delivery leaves a trace</h3>
          <p>Inspect provider responses, retries, and verification status per tenant.</p>
        </div>
      </div>

      <div className="audit-list">
        {deliveryFeed.map((row) => (
          <div className="audit-row" key={row.recipient}>
            <span className={`audit-badge audit-badge--${row.tone}`} aria-hidden="true">
              {row.tone === 'ok' ? <LuCheck /> : <LuTriangleAlert />}
            </span>
            <div className="audit-main">
              <span className="audit-recipient">{row.recipient}</span>
              <span className="audit-detail">{row.detail}</span>
            </div>
            <span className="audit-latency">{row.latency}</span>
          </div>
        ))}
      </div>
    </article>
  );
}

const invariants = [
  {
    icon: <LuShieldCheck />,
    title: 'Multi-tenant isolation',
    copy: 'Every project carries its own sender settings, rate limits, usage counters, and API keys.',
  },
  {
    icon: <LuLock />,
    title: 'Zero plaintext codes',
    copy: 'Six-digit codes are HMAC-hashed immediately; raw OTP values are discarded once queued.',
  },
  {
    icon: <LuRefreshCw />,
    title: 'Outbox durability',
    copy: 'Transient SMTP or HTTP timeouts retry with exponential backoff across independent workers.',
  },
  {
    icon: <LuDatabase />,
    title: 'Your own infrastructure',
    copy: 'Fastify API, PostgreSQL durability, and Redis state — run cleanly without hidden lock-in.',
  },
];

/* --------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */

export function Landing({ signedIn }: LandingProps) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <SiteHeader signedIn={signedIn} page="home" />

      <main id="main" className="site-main">
        <section className="hero">
          <div className="container hero-grid">
            <div className="hero-content">
              <div className="hero-status">
                <span className="status-pulse" aria-hidden="true" />
                <span>Multi-tenant email OTP infrastructure</span>
              </div>

              <h1 className="hero-h1">
                Email verification,
                <br />
                engineered as an API.
              </h1>

              <p className="hero-sub">
                Generate hashed six-digit codes, dispatch branded messages through async outbox
                workers, and verify user input against your own Postgres and Redis.
              </p>

              <div className="hero-actions">
                <a className="btn btn--primary" href={signedIn ? '/dashboard/' : '/signup'}>
                  <span>{signedIn ? 'Open console' : 'Start building'}</span>
                  <LuArrowRight className="icon" aria-hidden="true" />
                </a>
                <a className="btn btn--secondary" href="/dashboard/guide">
                  <span>Integration guide</span>
                </a>
              </div>

              <dl className="hero-specs">
                <div>
                  <dt>Code hashing</dt>
                  <dd>HMAC-SHA256</dd>
                </div>
                <div>
                  <dt>Delivery model</dt>
                  <dd>Async transactional outbox</dd>
                </div>
                <div>
                  <dt>API auth</dt>
                  <dd>Scoped bearer keys</dd>
                </div>
              </dl>
            </div>

            <div className="hero-visual">
              <OtpWorkbench />
            </div>
          </div>
        </section>

        <section className="section" id="how">
          <div className="container split-section">
            <div className="split-aside" data-reveal>
              <h2 className="section-title">
                Three endpoints.
                <br />
                Full observability.
              </h2>
              <p className="section-copy">
                Keep authentication logic inside your own backend while offloading OTP generation,
                rate limiting, brute-force caps, and retryable email dispatch.
              </p>
              <a className="inline-cta" href="/dashboard/guide">
                <span>Read the full API reference</span>
                <LuArrowRight className="icon" aria-hidden="true" />
              </a>
            </div>

            <div className="split-content">
              <ol className="flow-list">
                <Step index="01" title="Generate" chip="POST /v1/otp/generate">
                  Pass a destination address and optional metadata. Commander Auth hashes a
                  six-digit code, persists the verification record, and returns an opaque ID.
                </Step>
                <Step index="02" title="Deliver" chip="worker + outbox">
                  Background workers claim outbox jobs and dispatch branded templates through Brevo
                  or Resend, recording every provider attempt and retry timestamp.
                </Step>
                <Step index="03" title="Verify" chip="POST /v1/otp/verify">
                  Submit the verification ID and user input. Failed attempts increment lockouts,
                  expired challenges fail cleanly, and successful matches mark verified once.
                </Step>
              </ol>

              <FlowTrace />
            </div>
          </div>
        </section>

        <section className="section section--bordered" id="platform">
          <div className="container">
            <div className="section-header" data-reveal>
              <h2 className="section-title">Built for predictable authentication flows.</h2>
              <p className="section-copy">
                Explicit security boundaries, scoped project tokens, and zero hidden client state.
              </p>
            </div>

            <div className="arch-grid">
              <article className="arch-card arch-card--wide" data-reveal>
                <div className="arch-card-head">
                  <LuKeyRound className="arch-icon" aria-hidden="true" />
                  <div>
                    <h3>Scoped bearer keys, hashed at rest</h3>
                    <p>
                      Issue per-project secrets constrained strictly to what each service needs.
                      Secrets are displayed once on creation and revocable immediately.
                    </p>
                  </div>
                </div>

                <div className="verify-code-grid">
                  <div className="code-panel">
                    <div className="code-panel-head">
                      <LuTerminal aria-hidden="true" />
                      <span>Verify request</span>
                    </div>
                    <pre className="code-pre">
                      <code>
                        <span className="t-dim">$</span> curl -X POST
                        https://api.example.com/v1/otp/verify \{'\n  '}-H{' '}
                        <span className="t-str">"Authorization: Bearer cauth_live_..."</span> \
                        {'\n  '}-d{' '}
                        <span className="t-str">
                          {'\'{"verificationId":"9f2c...","code":"482913"}\''}
                        </span>
                      </code>
                    </pre>
                  </div>

                  <div className="code-panel">
                    <div className="code-panel-head">
                      <span>200 OK · Verified response</span>
                    </div>
                    <pre className="code-pre">
                      <code>
                        {'{\n  '}
                        <span className="t-str">"valid"</span>: <span className="t-num">true</span>,
                        {'\n  '}
                        <span className="t-str">"status"</span>:{' '}
                        <span className="t-str">"VERIFIED"</span>,{'\n  '}
                        <span className="t-str">"verificationId"</span>:{' '}
                        <span className="t-str">"9f2c8b04-7d3e"</span>
                        {'\n}'}
                      </code>
                    </pre>
                  </div>
                </div>

                <div className="scope-strip">
                  <span className="scope-pill">otp:write</span>
                  <span className="scope-pill">otp:read</span>
                  <span className="scope-pill">usage:read</span>
                </div>
              </article>

              <DeliveryAuditCard />
            </div>

            <div className="invariants-grid" data-reveal>
              {invariants.map((item) => (
                <div className="invariant-cell" key={item.title}>
                  <div className="invariant-head">
                    <span className="invariant-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <h3>{item.title}</h3>
                  </div>
                  <p>{item.copy}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="cta-band">
          <div className="container">
            <div className="cta-shell" data-reveal>
              <div className="cta-copy">
                <h2>Add email verification this afternoon.</h2>
                <p>
                  Create an organization, generate a project API key, and send your first six-digit
                  challenge in minutes.
                </p>
              </div>
              <div className="cta-actions">
                <a className="btn btn--primary" href={signedIn ? '/dashboard/' : '/signup'}>
                  <span>{signedIn ? 'Open console' : 'Create free workspace'}</span>
                  <LuArrowRight className="icon" aria-hidden="true" />
                </a>
                <a className="btn btn--secondary" href="/dashboard/guide">
                  <span>View AI setup prompt</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
