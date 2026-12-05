import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { LuCheck } from 'react-icons/lu';
import { ApiClient, ApiError } from '../shared/api.js';
import {
  clearOAuthErrorFromUrl,
  OAuthButtons,
  readOAuthErrorFromUrl,
} from '../shared/OAuthButtons.js';
import { Orb } from '../shared/Orb.js';
import { SiteHeader } from './SiteChrome.js';

interface PendingSignupChallenge {
  status: 'VERIFICATION_REQUIRED';
  verificationId: string;
  email: string;
  expiresAt: string;
  resendCooldownSeconds: number;
  maxAttempts: number;
  maxResends: number;
}

const api = new ApiClient();

interface AuthLayoutProps {
  page: 'login' | 'signup';
  kicker: string;
  headline: ReactNode;
  lede: string;
  points: string[];
  children: ReactNode;
}

function AuthLayout({ page, kicker, headline, lede, points, children }: AuthLayoutProps) {
  return (
    <>
      <SiteHeader signedIn={false} page={page} />
      <div className="auth-page" data-page={page}>
        <aside className="auth-aside">
          <div className="auth-pitch">
            <p className="kicker kicker--light">{kicker}</p>
            <h1>{headline}</h1>
            <p>{lede}</p>
            <ul className="auth-points">
              {points.map((point) => (
                <li key={point}>
                  <LuCheck aria-hidden="true" />
                  {point}
                </li>
              ))}
            </ul>
          </div>

          <p className="auth-aside-foot">Self-hosted email OTP as a service</p>
        </aside>

        <main className="auth-main">
          <Orb
            className="auth-orb"
            colors={['#9c43fe', '#4cc2e9', '#101499']}
            hoverIntensity={1}
            trail={1}
            rotateOnHover
            followCursor
          />

          <div className="auth-card">{children}</div>
        </main>
      </div>
    </>
  );
}

function usePageSetup(title: string, page: 'login' | 'signup'): void {
  useEffect(() => {
    document.title = title;
    document.body.dataset.page = page;

    return () => {
      delete document.body.dataset.page;
    };
  }, [title, page]);

  useEffect(() => {
    let cancelled = false;

    api
      .request('/v1/console/me')
      .then(() => {
        if (!cancelled) {
          window.location.replace('/dashboard/');
        }
      })
      .catch(() => {
        // Signed out is the expected state here.
      });

    return () => {
      cancelled = true;
    };
  }, []);
}

function FormError({ message }: { message: string }) {
  return (
    <p className="form-error" id="formError" role="alert" hidden={message === ''}>
      {message}
    </p>
  );
}

export function LoginPage() {
  usePageSetup('Sign in — Commander Auth', 'login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(readOAuthErrorFromUrl);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    clearOAuthErrorFromUrl();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');

    const trimmedEmail = email.trim();

    if (trimmedEmail === '' || password === '') {
      setError('Enter your email and password.');
      return;
    }

    setBusy(true);

    try {
      await api.request('/v1/console/auth/login', {
        method: 'POST',
        body: { email: trimmedEmail, password },
      });
      window.location.assign('/dashboard/');
    } catch (requestError) {
      const message =
        requestError instanceof ApiError && requestError.status === 429
          ? 'Too many attempts. Wait a few minutes, then try again.'
          : requestError instanceof Error
            ? requestError.message
            : 'Could not sign in.';

      setError(message);
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      page="login"
      kicker="Tenant console"
      headline={
        <>
          Every code,
          <br />
          every delivery.
        </>
      }
      lede="Sign in to manage projects, issue keys, and follow each message from the queue to the inbox."
      points={[
        'Switch organizations without signing out.',
        'Watch verifications and retries as they happen.',
        'Revoke a key the moment it leaks.',
      ]}
    >
      <p className="kicker">Welcome back</p>
      <h1>Sign in</h1>
      <p className="auth-sub">Use Google, GitHub, or the email you signed up with.</p>

      <OAuthButtons intent="login" />

      <form className="auth-form" id="loginForm" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            placeholder="ada@example.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            maxLength={200}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        <FormError message={error} />

        <button
          type="submit"
          className="button button--dark button--wide"
          id="submit"
          disabled={busy}
        >
          {busy ? 'Working…' : 'Sign in'}
        </button>
      </form>

      <p className="auth-switch">
        New here? <a href="/signup">Create an account</a>
      </p>
      <p className="auth-key-link">
        Have a tenant API key? <a href="/dashboard/">Use the key console</a>
      </p>
    </AuthLayout>
  );
}

export function SignupPage() {
  usePageSetup('Create your account — Commander Auth', 'signup');

  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(readOAuthErrorFromUrl);
  const [busy, setBusy] = useState(false);

  const [challenge, setChallenge] = useState<PendingSignupChallenge | null>(null);
  const [code, setCode] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendBusy, setResendBusy] = useState(false);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const activeVerificationId = challenge?.verificationId;

  useEffect(() => {
    clearOAuthErrorFromUrl();
  }, []);

  useEffect(() => {
    if (activeVerificationId === undefined) {
      return undefined;
    }

    const timer = window.setTimeout(() => codeInputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [activeVerificationId]);

  useEffect(() => {
    if (resendCooldown <= 0) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');

    const body = {
      name: name.trim(),
      companyName: companyName.trim(),
      email: email.trim(),
      password,
    };

    if (body.name === '' || body.companyName === '' || body.email === '' || body.password === '') {
      setError('Fill in every field to continue.');
      return;
    }

    if (body.password.length < 10) {
      setError('Use at least 10 characters for the password.');
      return;
    }

    setBusy(true);

    try {
      const result = await api.request<PendingSignupChallenge>('/v1/console/auth/signup', {
        method: 'POST',
        body,
      });
      setChallenge(result);
      setCode('');
      setVerifyError('');
      setInfoNotice(`We sent a 6-digit verification code to ${result.email}.`);
      setResendCooldown(result.resendCooldownSeconds);
      setBusy(false);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not create the account.',
      );
      setBusy(false);
    }
  }

  async function submitVerification(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (challenge === null) {
      return;
    }

    setVerifyError('');
    const cleaned = code.trim();

    if (!/^\d{6}$/.test(cleaned)) {
      setVerifyError('Enter the 6-digit verification code sent to your email.');
      return;
    }

    setBusy(true);

    try {
      await api.request('/v1/console/auth/signup/verify', {
        method: 'POST',
        body: { verificationId: challenge.verificationId, code: cleaned },
      });
      window.location.assign('/dashboard/');
    } catch (requestError) {
      setVerifyError(
        requestError instanceof Error ? requestError.message : 'Could not verify the code.',
      );
      setBusy(false);
    }
  }

  async function handleResend(): Promise<void> {
    if (challenge === null || busy || resendBusy || resendCooldown > 0) {
      return;
    }

    setVerifyError('');
    setResendBusy(true);

    try {
      const refreshed = await api.request<PendingSignupChallenge>(
        '/v1/console/auth/signup/resend',
        {
          method: 'POST',
          body: { verificationId: challenge.verificationId },
        },
      );
      setChallenge(refreshed);
      setCode('');
      setInfoNotice(`A new 6-digit verification code was sent to ${refreshed.email}.`);
      setResendCooldown(refreshed.resendCooldownSeconds);
    } catch (requestError) {
      if (
        requestError instanceof ApiError &&
        requestError.status === 429 &&
        requestError.retryAfterSeconds !== undefined &&
        requestError.retryAfterSeconds > 0
      ) {
        setResendCooldown(requestError.retryAfterSeconds);
      }

      setVerifyError(
        requestError instanceof Error ? requestError.message : 'Could not resend the code.',
      );
    } finally {
      setResendBusy(false);
    }
  }

  function resetToDetails(): void {
    setChallenge(null);
    setCode('');
    setVerifyError('');
    setInfoNotice('');
    setResendCooldown(0);
    setBusy(false);
    setError('');
  }

  const signupHeadline = (
    <>
      Your first code
      <br />
      is a minute away.
    </>
  );
  const signupPoints = [
    'Verify your email with a 6-digit code, or continue with Google or GitHub.',
    'Several organizations per account, with a switcher.',
    'Keys are shown once and stored only as a hash.',
  ];

  if (challenge !== null) {
    return (
      <AuthLayout
        page="signup"
        kicker="Start here"
        headline={signupHeadline}
        lede="Create an organization, get a starter project, and copy an API key. No setup call, no sales form."
        points={signupPoints}
      >
        <p className="kicker">Verify email</p>
        <h1>Check your inbox</h1>
        <p className="auth-sub">
          Enter the 6-digit code sent to <strong>{challenge.email}</strong> to finish creating your
          workspace.
        </p>

        {infoNotice !== '' && verifyError === '' ? (
          <p className="form-info" role="status">
            {infoNotice}
          </p>
        ) : null}

        <form className="auth-form" id="verifySignupForm" noValidate onSubmit={submitVerification}>
          <div className="field">
            <label htmlFor="verifyCode">Verification code</label>
            <input
              ref={codeInputRef}
              id="verifyCode"
              name="code"
              className="otp-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="000000"
              required
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
              }}
            />
          </div>

          <FormError message={verifyError} />

          <button
            className="button button--dark button--wide"
            type="submit"
            disabled={busy || resendBusy}
          >
            {busy ? 'Verifying code...' : 'Verify & create account'}
          </button>
        </form>

        <div className="verify-actions">
          <button
            className="button-secondary"
            type="button"
            disabled={busy || resendBusy || resendCooldown > 0}
            onClick={handleResend}
          >
            {resendBusy
              ? 'Sending new code...'
              : resendCooldown > 0
                ? `Resend code in ${resendCooldown}s`
                : 'Resend code'}
          </button>
          <button
            className="button-link"
            type="button"
            disabled={busy || resendBusy}
            onClick={resetToDetails}
          >
            Use a different email
          </button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      page="signup"
      kicker="Start here"
      headline={signupHeadline}
      lede="Create an organization, get a starter project, and copy an API key. No setup call, no sales form."
      points={signupPoints}
    >
      <p className="kicker">Create account</p>
      <h1>Start building</h1>
      <p className="auth-sub">You will be the owner of the first organization.</p>

      <OAuthButtons intent="signup" />

      <form className="auth-form" id="signupForm" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="name">Your name</label>
          <input
            id="name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={120}
            placeholder="Ada Lovelace"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="companyName">Organization name</label>
          <input
            id="companyName"
            name="companyName"
            type="text"
            autoComplete="organization"
            maxLength={200}
            placeholder="Acme Labs"
            required
            value={companyName}
            onChange={(event) => setCompanyName(event.target.value)}
          />
          <span className="field-hint">Shown in the console and in the OTP email.</span>
        </div>

        <div className="field">
          <label htmlFor="email">Work email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            placeholder="ada@example.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            maxLength={200}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <span className="field-hint">At least 10 characters.</span>
        </div>

        <FormError message={error} />

        <button
          type="submit"
          className="button button--dark button--wide"
          id="submit"
          disabled={busy}
        >
          {busy ? 'Working…' : 'Create account'}
        </button>
      </form>

      <p className="auth-switch">
        Already have an account? <a href="/login">Sign in</a>
      </p>
      <p className="auth-legal">
        By creating an account you agree to use this deployment responsibly. It is your own server;
        you control the data.
      </p>
    </AuthLayout>
  );
}
