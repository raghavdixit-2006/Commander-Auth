import { LuArrowDown, LuArrowRight } from 'react-icons/lu';
import { SiteFooter, SiteHeader } from './SiteChrome.js';

interface LandingProps {
  signedIn: boolean;
}

export function Landing({ signedIn }: LandingProps) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <SiteHeader signedIn={signedIn} />

      <main id="main">
        <section className="hero">
          <div className="container hero-copy">
            <h1 className="hero-h1">
              <span>
                <span className="hero-h1__soft">Email verification,</span>
              </span>
              <span>as an API.</span>
            </h1>
            <p className="hero-sub">
              Send a six-digit code, verify it, and inspect every delivery. Your database, your
              branding, your keys.
            </p>
            <div className="hero-actions">
              <a className="button button--dark" href="/signup">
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
            <div className="band-glow band-glow--one" aria-hidden="true"></div>
            <div className="band-glow band-glow--two" aria-hidden="true"></div>
            <div className="band-grid" aria-hidden="true"></div>
            <div className="band-sweep" aria-hidden="true"></div>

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
                  <p className="product-eyebrow"># Project Horizon · Production</p>
                  <h2 className="product-title">Verification detail</h2>
                  <p className="product-meta">
                    <span className="product-avatars" aria-hidden="true">
                      <span className="product-avatar product-avatar--one"></span>
                      <span className="product-avatar product-avatar--two"></span>
                      <span className="product-avatar product-avatar--three"></span>
                    </span>
                    <svg className="product-clock" viewBox="0 0 14 14" aria-hidden="true">
                      <circle cx="7" cy="7" r="7" fill="#d9dede" />
                      <path
                        d="M7 3.6V7.2l2.3 1.4"
                        stroke="#f4f6f6"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                    </svg>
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

                    <div className="product-row">
                      <span className="product-dot product-dot--ok" aria-hidden="true">
                        <svg viewBox="0 0 15 15" aria-hidden="true">
                          <circle cx="7.5" cy="7.5" r="7.5" fill="#188f5b" />
                          <path
                            d="M4.1 7.65 6.2 9.7 10.9 5"
                            fill="none"
                            stroke="#fff"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                      <div className="product-row__text">
                        <p>Code verified in 12 seconds</p>
                        <span>Attempt 1 of 5 · code expires in 9m 48s</span>
                      </div>
                      <span className="product-row__time">just now</span>
                    </div>

                    <div className="product-row">
                      <span className="product-dot" aria-hidden="true">
                        <svg viewBox="0 0 15 15" aria-hidden="true">
                          <circle cx="7.5" cy="7.5" r="7.5" fill="#e5a11a" />
                          <path
                            d="M7.5 6.2v3.2"
                            stroke="#fff"
                            strokeWidth="1.3"
                            strokeLinecap="round"
                          />
                          <circle cx="7.5" cy="4.3" r="0.85" fill="#fff" />
                        </svg>
                      </span>
                      <div className="product-row__text">
                        <p>Delivery accepted by Brevo</p>
                        <span>Message 9f2c… · 0 retries · 318 ms</span>
                      </div>
                      <span className="product-row__time">12s</span>
                    </div>
                  </div>
                </div>
              </article>
            </div>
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
              <li className="step" data-reveal>
                <span className="step-index">1</span>
                <div className="step-body">
                  <h3>Generate</h3>
                  <p>
                    Send an email address. Commander Auth creates a six-digit code, hashes it, and
                    queues the message. The response carries a verification id and nothing secret.
                  </p>
                  <code className="code-chip">POST /v1/otp/generate</code>
                </div>
              </li>

              <li className="step" data-reveal>
                <span className="step-index">2</span>
                <div className="step-body">
                  <h3>Deliver</h3>
                  <p>
                    The worker sends a branded email through Brevo, Resend, or a local Mailpit
                    inbox. Failures are retried and every provider attempt is kept.
                  </p>
                  <code className="code-chip">worker + outbox</code>
                </div>
              </li>

              <li className="step" data-reveal>
                <span className="step-index">3</span>
                <div className="step-body">
                  <h3>Verify</h3>
                  <p>
                    Send the id and the code back. Wrong guesses are counted and limited, codes
                    expire, and the result is recorded against the tenant.
                  </p>
                  <code className="code-chip">POST /v1/otp/verify</code>
                </div>
              </li>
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
              <article className="bento-card bento-card--dark bento-card--wide" data-reveal>
                <div className="bento-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="7.5" cy="15.5" r="4.5" />
                    <path d="m10.8 12.2 8.2-8.2" />
                    <path d="m16 4 4 4" />
                    <path d="m18 6 2 2" />
                  </svg>
                </div>
                <h3>Keys that open one door.</h3>
                <p>
                  Grant only the scopes a service needs. Secrets are shown once, stored hashed, and
                  revocable the moment one leaks.
                </p>
                <div className="code-pair">
                  <div className="code-sample">
                    <p className="code-label">cURL</p>
                    <pre className="terminal">
                      <code>
                        <span className="t-dim">$</span>
                        {' curl -X POST /v1/otp/generate \\\n  -H '}
                        <span className="t-str">"Authorization: Bearer cauth_live_…"</span>
                        {' \\\n  -d '}
                        <span className="t-str">{'\'{"email":"ada@example.com"}\''}</span>
                        {'\n\n'}
                        <span className="t-dim">{'{ "id": "9f2c…", "status": "PENDING" }'}</span>
                      </code>
                    </pre>
                  </div>
                  <div className="code-sample">
                    <p className="code-label">JavaScript</p>
                    <pre className="terminal">
                      <code>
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
                      </code>
                    </pre>
                  </div>
                </div>
                <div className="scope-row">
                  <span className="scope">otp:write</span>
                  <span className="scope">otp:read</span>
                  <span className="scope">usage:read</span>
                </div>
              </article>

              <article className="bento-card" data-reveal>
                <div className="bento-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 5h16v14H4z" />
                    <path d="m4 7 8 5 8-5" />
                  </svg>
                </div>
                <h3>Every delivery leaves a trail.</h3>
                <p>See each provider attempt, response, and retry without opening a log file.</p>
                <div className="event-list" aria-hidden="true">
                  <div className="event">
                    <span className="event-dot event-dot--ok"></span>
                    <span className="event-name">Brevo accepted</span>
                    <span className="event-time">318 ms</span>
                  </div>
                  <div className="event">
                    <span className="event-dot event-dot--ok"></span>
                    <span className="event-name">Code verified</span>
                    <span className="event-time">12 s</span>
                  </div>
                  <div className="event">
                    <span className="event-dot"></span>
                    <span className="event-name">Expiry sweep</span>
                    <span className="event-time">10 m</span>
                  </div>
                </div>
              </article>

              <article className="bento-card" data-reveal>
                <div className="bento-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                    <path d="M3 10h18" />
                  </svg>
                </div>
                <h3>One login. Many tenants.</h3>
                <p>
                  Organizations own projects. Projects own keys and allowed origins. Nothing leaks
                  across the boundary, including limits and usage counts.
                </p>
                <div className="tenant-map" aria-hidden="true">
                  <span className="tenant-node tenant-node--org">Organization</span>
                  <span className="tenant-link"></span>
                  <span className="tenant-row">
                    <span className="tenant-node">Web app</span>
                    <span className="tenant-node">Staging</span>
                    <span className="tenant-node">Worker</span>
                  </span>
                </div>
              </article>

              <article className="bento-card bento-card--tint bento-card--wide" data-reveal>
                <div className="bento-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <ellipse cx="12" cy="5" rx="8" ry="3" />
                    <path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
                    <path d="M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7" />
                  </svg>
                </div>
                <h3>Your data stays yours.</h3>
                <p>
                  Run it on your own Postgres and Redis. Choose your email provider. There is no
                  per-email markup and no third-party copy of your verification history.
                </p>
                <div className="stack-row">
                  <span className="stack-pill">Postgres</span>
                  <span className="stack-pill">Redis</span>
                  <span className="stack-pill">Brevo</span>
                  <span className="stack-pill">Resend</span>
                  <span className="stack-pill">Mailpit</span>
                </div>
              </article>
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
            <a className="button button--dark" href="/signup">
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
