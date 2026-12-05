import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  clearOAuthErrorFromUrl,
  OAuthButtons,
  readOAuthErrorFromUrl,
} from '../shared/OAuthButtons.js';
import { TopNav } from '../shared/TopNav.js';
import '../shared/top-nav.css';

interface AuthScreenProps {
  sessionNotice: string;
  keyNotice: string;
  openKey: boolean;
  onSessionLogin: (email: string, password: string) => Promise<string | null>;
  onKeyLogin: (key: string) => Promise<string | null>;
}

/**
 * The console sign-in card. Matches the legacy auth screen: email and password
 * first, with the API-key form inside a details element for key-only callers.
 */
export function AuthScreen({
  sessionNotice,
  keyNotice,
  openKey,
  onSessionLogin,
  onKeyLogin,
}: AuthScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [sessionError, setSessionError] = useState(() => readOAuthErrorFromUrl() || sessionNotice);
  const [keyError, setKeyError] = useState(keyNotice);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    clearOAuthErrorFromUrl();
    const timer = window.setTimeout(() => emailRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, []);

  async function submitSession(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSessionError('');
    setKeyError('');

    const trimmed = email.trim();

    if (trimmed === '' || password === '') {
      setSessionError('Enter your email and password.');
      return;
    }

    setBusy(true);
    const error = await onSessionLogin(trimmed, password);

    if (error !== null) {
      setSessionError(error);
      setBusy(false);
    }
  }

  async function submitKey(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSessionError('');
    setKeyError('');

    const value = apiKey.trim();

    if (value === '') {
      setKeyError('Paste an API key to continue.');
      return;
    }

    setBusy(true);
    const error = await onKeyLogin(value);

    if (error !== null) {
      setKeyError(error);
      setBusy(false);
    }
  }

  return (
    <>
      <TopNav
        brandHref="/"
        sectionTitle="Console"
        links={[
          { label: 'Overview', href: '/' },
          { label: 'User guide', href: '/dashboard/guide' },
          { label: 'API reference', href: '/docs', external: true },
        ]}
        actions={[{ label: 'Create account', href: '/signup', variant: 'primary' }]}
      />
      <div id="auth" className="auth">
        <aside className="auth-aside">
          <div className="auth-pitch">
            <p className="eyebrow eyebrow-light">Tenant console</p>
            <h1>
              Every code,
              <br />
              every delivery.
            </h1>
            <p className="auth-lede">
              Watch verification volume, follow each email attempt, and manage the keys and branding
              behind your flow.
            </p>
            <ul className="auth-points">
              <li>
                <span className="point-dot" aria-hidden="true"></span>Live delivery health
              </li>
              <li>
                <span className="point-dot" aria-hidden="true"></span>Keys and branding together
              </li>
              <li>
                <span className="point-dot" aria-hidden="true"></span>Organizations and projects,
                one login
              </li>
            </ul>
          </div>

          <p className="auth-aside-foot">Self-hosted email OTP as a service</p>
        </aside>

        <main className="auth-main">
          <div className="auth-card">
            <p className="eyebrow">Sign in</p>
            <h2>Welcome back</h2>
            <p className="auth-sub">
              Continue with Google, GitHub, email and password, or paste a tenant API key.
            </p>

            <OAuthButtons intent="login" />

            <form id="sessionForm" className="auth-form" noValidate onSubmit={submitSession}>
              <div className="field">
                <label htmlFor="loginEmail">Email</label>
                <input
                  id="loginEmail"
                  name="loginEmail"
                  className="input"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  ref={emailRef}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="loginPassword">Password</label>
                <input
                  id="loginPassword"
                  name="loginPassword"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  maxLength={200}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>

              <p
                className="field-error"
                id="sessionError"
                role="alert"
                hidden={sessionError === ''}
              >
                {sessionError}
              </p>

              <button
                type="submit"
                className="button primary wide"
                id="sessionSubmit"
                disabled={busy}
              >
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>

            <p className="auth-note">
              New here? <a href="/signup">Create an account</a>. A session is an httpOnly cookie, so
              scripts on this page cannot read it.
            </p>

            <details className="auth-key" open={openKey}>
              <summary>Use an API key instead</summary>

              <form id="authForm" className="auth-form" noValidate onSubmit={submitKey}>
                <div className="field">
                  <label htmlFor="apiKey">API key</label>
                  <div className="secret-field">
                    <input
                      id="apiKey"
                      name="apiKey"
                      className="input mono-input"
                      type={keyVisible ? 'text' : 'password'}
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      placeholder="cauth_live_…"
                      required
                      value={apiKey}
                      onChange={(event) => setApiKey(event.target.value)}
                    />
                    <button
                      type="button"
                      className="button small secret-toggle"
                      id="toggleKey"
                      aria-label={keyVisible ? 'Hide API key' : 'Show API key'}
                      aria-pressed={keyVisible}
                      onClick={() => setKeyVisible((visible) => !visible)}
                    >
                      {keyVisible ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <p className="field-error" id="authError" role="alert" hidden={keyError === ''}>
                  {keyError}
                </p>

                <button type="submit" className="button wide" id="authSubmit" disabled={busy}>
                  {busy ? 'Connecting…' : 'Connect with a key'}
                </button>
              </form>

              <p className="auth-note">
                Stored in <code>sessionStorage</code>. Closing the tab signs you out.
              </p>

              <div className="auth-help">
                <p>Need a key? Create one on the server:</p>
                <code>pnpm create-api-key</code>
                <p className="auth-guide">
                  <a href="/dashboard/guide">Read the user guide</a>
                </p>
              </div>
            </details>
          </div>
        </main>
      </div>
    </>
  );
}
