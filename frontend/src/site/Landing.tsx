import { type ReactNode, useEffect, useRef } from 'react';
import {
  LuArrowDown,
  LuArrowRight,
  LuCheck,
  LuClock,
  LuKeyRound,
  LuMail,
  LuTriangleAlert,
} from 'react-icons/lu';
import { Orb } from '../shared/Orb.js';
import { TextType } from '../shared/TextType.js';
import { SiteFooter, SiteHeader } from './SiteChrome.js';

interface LandingProps {
  signedIn: boolean;
}

/* --------------------------------------------------------------------------
   Hero console preview
   -------------------------------------------------------------------------- */

interface ProductRowProps {
  tone: 'ok' | 'warn';
  title: string;
  detail: string;
  time: string;
}

function ProductRow({ tone, title, detail, time }: ProductRowProps) {
  return (
    <div className="product-row">
      <span className={`product-dot product-dot--${tone}`} aria-hidden="true">
        {tone === 'ok' ? <LuCheck /> : <LuTriangleAlert />}
      </span>
      <div className="product-row__text">
        <p>{title}</p>
        <span>{detail}</span>
      </div>
      <span className="product-row__time">{time}</span>
    </div>
  );
}

function ProductPreview() {
  return (
    <div className="product-wrap">
      <article
        className="product-card"
        aria-label="Example verification in the Commander Auth console"
      >
        <div className="product-chrome">
          <span className="chrome-dots" aria-hidden="true">
            <i></i>
            <i></i>
            <i></i>
          </span>
          <span className="chrome-url">console.commander-auth.dev</span>
        </div>

        <div className="product-body">
          <h2 className="product-title">Verification detail</h2>
          <p className="product-meta">
            <span className="product-avatars" aria-hidden="true">
              <span className="product-avatar product-avatar--one"></span>
              <span className="product-avatar product-avatar--two"></span>
              <span className="product-avatar product-avatar--three"></span>
            </span>
            <span className="product-clock" aria-hidden="true">
              <LuClock />
            </span>
            <span>ada@example.com</span>
            <span className="product-sep" aria-hidden="true">
              •
            </span>
            <span>6-digit code</span>
            <span className="product-sep" aria-hidden="true">
              •
            </span>
            <span className="product-ok">Delivered</span>
          </p>

          <div className="product-tabs" aria-hidden="true">
            <span className="product-tab product-tab--active">Overview</span>
            <span className="product-tab">Deliveries</span>
            <span className="product-tab">Attempts</span>
            <span className="product-tab">Events</span>
          </div>

          <div className="product-panel">
            <p className="product-panel__title">Verification activity</p>
            <ProductRow
              tone="ok"
              title="Code verified in 12 seconds"
              detail="Attempt 1 of 5 · code expires in 9m 48s"
              time="just now"
            />
            <ProductRow
              tone="warn"
              title="Delivery accepted by Brevo"
              detail="Message 9f2c… · 0 retries · 318 ms"
              time="12s"
            />
          </div>
        </div>
      </article>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Code samples
   -------------------------------------------------------------------------- */

interface CodeSampleProps {
  label: string;
  children: ReactNode;
}

function CodeSample({ label, children }: CodeSampleProps) {
  return (
    <div className="code-sample">
      <p className="code-label">{label}</p>
      <pre className="terminal">
        <code>{children}</code>
      </pre>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Platform cards
   -------------------------------------------------------------------------- */

interface BentoCardProps {
  tone: 'dark' | 'flow';
  wide?: boolean;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}

function BentoCard({ tone, wide = false, icon, title, children }: BentoCardProps) {
  return (
    <article
      className={`bento-card bento-card--${tone}${wide ? ' bento-card--wide' : ''}`}
      data-reveal
    >
      <div className="bento-icon" aria-hidden="true">
        {icon}
      </div>
      <h3>{title}</h3>
      {children}
    </article>
  );
}

type EventTone = 'ok' | 'warn' | 'idle';

const deliveryEvents: ReadonlyArray<{ name: string; time: string; tone: EventTone }> = [
  { name: 'Delivered', time: '318 ms', tone: 'ok' },
  { name: 'Retry 1 accepted', time: '2 s', tone: 'warn' },
  { name: 'Brevo timeout', time: '12 s', tone: 'idle' },
  { name: 'Code verified', time: '14 s', tone: 'ok' },
  { name: 'Expiry sweep', time: '10 m', tone: 'idle' },
];

function EventTrail() {
  return (
    <div className="event-list" aria-hidden="true">
      {deliveryEvents.map((event) => (
        <div className="event" key={event.name}>
          <span
            className={`event-dot${event.tone === 'idle' ? '' : ` event-dot--${event.tone}`}`}
          />
          <span className="event-name">{event.name}</span>
          <span className="event-time">{event.time}</span>
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------------------
   How it works
   -------------------------------------------------------------------------- */

interface StepProps {
  index: number;
  title: string;
  chip: string;
  children: ReactNode;
}

function Step({ index, title, chip, children }: StepProps) {
  return (
    <li className="step" data-reveal>
      <span className="step-index">{index}</span>
      <div className="step-body">
        <h3>{title}</h3>
        <p>{children}</p>
        <code className="code-chip">{chip}</code>
      </div>
    </li>
  );
}

/* --------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */

export function Landing({ signedIn }: LandingProps) {
  const heroRef = useRef<HTMLDivElement | null>(null);
  const orbStageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stage = orbStageRef.current;

    if (!stage) {
      return;
    }

    let raf = 0;

    const syncFade = (): void => {
      raf = 0;
      const heroHeight = heroRef.current?.offsetHeight || window.innerHeight || 720;
      const fadeDistance = Math.max(220, heroHeight * 0.55);
      const linear = Math.min(1, Math.max(0, window.scrollY / fadeDistance));
      const eased = linear * linear * (3 - 2 * linear);
      const opacity = 0.18 + eased * (0.94 - 0.18);
      const blur = (1 - eased) * 5;

      stage.style.setProperty('--orb-opacity', opacity.toFixed(3));
      stage.style.setProperty('--orb-blur', `${blur.toFixed(2)}px`);
    };

    const scheduleSync = (): void => {
      if (!raf) {
        raf = requestAnimationFrame(syncFade);
      }
    };

    syncFade();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
    };
  }, []);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <div className="landing-backdrop" aria-hidden="true"></div>
      <div className="landing-orb-stage" ref={orbStageRef} aria-hidden="true">
        <Orb
          className="landing-orb"
          colors={['#9c43fe', '#4cc2e9', '#101499']}
          hoverIntensity={1}
          trail={1}
          rotateOnHover
          followCursor
        />
      </div>

      <SiteHeader signedIn={signedIn} />

      <main id="main">
        <section className="hero">
          <div className="container hero-copy" ref={heroRef}>
            <h1 className="hero-h1">
              <span>
                <span className="hero-h1__soft">Email verification,</span>
              </span>
              <span className="hero-h1__typed">
                <TextType
                  as="span"
                  text={['as an API.', 'in 3 calls.', 'for any app.', 'at any scale.']}
                  typingSpeed={75}
                  initialDelay={350}
                  pauseDuration={1500}
                  deletingSpeed={50}
                  deleteMode="backspace"
                  typeEffect="fade"
                  mistakes={0.2}
                  cursorStyle="bar"
                  cursorColor="#7fe1f2"
                  cursorGlide
                  showCursor
                />
              </span>
            </h1>
            <p className="hero-sub">
              Send a six-digit code, verify it, and inspect every delivery. Your database, your
              branding, your keys.
            </p>
            <div className="hero-actions">
              <a className="button button--light" href="/signup">
                Create account
                <LuArrowRight className="icon" aria-hidden="true" />
              </a>
              <a className="text-link" href="#how">
                See how it works
                <LuArrowDown className="icon" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="hero-band">
            <ProductPreview />
          </div>
        </section>

        <section className="section section--how" id="how">
          <div className="container section-grid">
            <div className="section-aside" data-reveal>
              <p className="kicker">How it works</p>
              <h2 className="section-title">
                Three calls.
                <br />
                One clean flow.
              </h2>
              <p className="section-copy">
                The API creates the code. The worker sends the email. Your app verifies what the
                user typed. Every step is recorded, retried, and scoped to one tenant.
              </p>
              <a className="text-link" href="/dashboard/guide">
                Read the integration guide
                <LuArrowRight className="icon" aria-hidden="true" />
              </a>
            </div>

            <ol className="steps">
              <Step index={1} title="Generate" chip="POST /v1/otp/generate">
                Send an email address. Commander Auth creates a six-digit code, hashes it, and
                queues the message. The response carries a verification id and nothing secret.
              </Step>
              <Step index={2} title="Deliver" chip="worker + outbox">
                The worker sends a branded email through Brevo, Resend, or a local Mailpit inbox.
                Failures are retried and every provider attempt is kept.
              </Step>
              <Step index={3} title="Verify" chip="POST /v1/otp/verify">
                Send the id and the code back. Wrong guesses are counted and limited, codes expire,
                and the result is recorded against the tenant.
              </Step>
            </ol>
          </div>
        </section>

        <section className="section section--platform" id="platform">
          <div className="container">
            <div className="section-heading" data-reveal>
              <h2 className="section-title">
                Built like infrastructure,
                <br />
                ready for production.
              </h2>
              <p className="section-copy">
                Tenant isolation, scoped keys, delivery retries, and a full audit trail. No hidden
                state in the browser.
              </p>
            </div>

            <div className="bento">
              <BentoCard tone="dark" wide icon={<LuKeyRound />} title="Keys that open one door.">
                <p>
                  Grant only the scopes a service needs. Secrets are shown once, stored hashed, and
                  revocable the moment one leaks.
                </p>
                <div className="code-pair">
                  <CodeSample label="cURL">
                    <span className="t-dim">$</span>
                    {' curl -X POST /v1/otp/generate \\\n  -H '}
                    <span className="t-str">"Authorization: Bearer cauth_live_…"</span>
                    {' \\\n  -d '}
                    <span className="t-str">{'\'{"email":"ada@example.com"}\''}</span>
                    {'\n\n'}
                    <span className="t-dim">{'{ "id": "9f2c…", "status": "PENDING" }'}</span>
                  </CodeSample>
                  <CodeSample label="JavaScript">
                    <span className="t-dim">const</span>
                    {' url = '}
                    <span className="t-str">"/v1/otp/generate"</span>
                    {';\n'}
                    <span className="t-dim">const</span>
                    {' email = '}
                    <span className="t-str">"ada@example.com"</span>
                    {';\n'}
                    <span className="t-dim">const</span>
                    {' auth = '}
                    <span className="t-str">
                      {'`Bearer $'}
                      {'{key}`'}
                    </span>
                    {';\n'}
                    <span className="t-dim">const</span>
                    {' res = '}
                    <span className="t-dim">await</span>
                    {' fetch(url, {\n  method: '}
                    <span className="t-str">"POST"</span>
                    {
                      ',\n  headers: { authorization: auth },\n  body: JSON.stringify({ email }),\n});\n\n'
                    }
                    <span className="t-dim">{'// 201 PENDING'}</span>
                  </CodeSample>
                </div>
                <div className="scope-row">
                  {['otp:write', 'otp:read', 'usage:read'].map((scope) => (
                    <span className="scope" key={scope}>
                      {scope}
                    </span>
                  ))}
                </div>
              </BentoCard>

              <BentoCard tone="flow" icon={<LuMail />} title="Every delivery leaves a trail.">
                <p>See each provider attempt, response, and retry without opening a log file.</p>
                <EventTrail />
              </BentoCard>
            </div>
          </div>
        </section>

        <section className="cta">
          <div className="container cta-inner" data-reveal>
            <h2>
              Add email verification
              <br />
              this afternoon.
            </h2>
            <p>
              Create an account, make a project, and copy a key. Your first code is minutes away.
            </p>
            <a className="button button--light" href="/signup">
              Create account
              <LuArrowRight className="icon" aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
