import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { LuCheck } from 'react-icons/lu';
import { ApiClient, ApiError } from '../shared/api.js';
import { BrandMark } from '../shared/BrandMark.js';
import { Orb } from '../shared/Orb.js';

const api = new ApiClient();

/** The auth aside is hidden below 941px, so the orb has nothing to fill there. */
function useAsideVisible(): boolean {
  const query = '(min-width: 941px)';
  const [visible, setVisible] = useState(() => window.matchMedia?.(query).matches ?? true);

  useEffect(() => {
    const media = window.matchMedia?.(query);

    if (!media) {
      return;
    }

    const update = () => setVisible(media.matches);
    update();
    media.addEventListener('change', update);

    return () => media.removeEventListener('change', update);
  }, []);

  return visible;
}

interface AuthLayoutProps {
  page: 'login' | 'signup';
  kicker: string;
  headline: ReactNode;
  lede: string;
  points: string[];
  children: ReactNode;
}

function AuthLayout({ page, kicker, headline, lede, points, children }: AuthLayoutProps) {
  const asideVisible = useAsideVisible();

  return (
    <div className="auth-page" data-page={page}>
      <aside className="auth-aside">
        {asideVisible ? (
          <Orb
            className="auth-orb"
            colors={['#9c43fe', '#4cc2e9', '#101499']}
            hoverIntensity={1}
            trail={1}
            rotateOnHover
            followCursor
          />
        ) : null}

        <a className="brand" href="/" aria-label="Commander Auth home">
          <BrandMark className="brand-mark" />
          <span className="brand-name">Commander Auth</span>
        </a>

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
        <div className="auth-card">
          <div className="auth-mobile-brand">
            <a className="brand" href="/" aria-label="Commander Auth home">
              <BrandMark className="brand-mark" />
              <span className="brand-name">Commander Auth</span>
            </a>
          </div>
          {children}
        </div>
      </main>
    </div>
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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      <p className="auth-sub">Use the email and password you signed up with.</p>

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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      await api.request('/v1/console/auth/signup', { method: 'POST', body });
      window.location.assign('/dashboard/');
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not create the account.',
      );
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      page="signup"
      kicker="Start here"
      headline={
        <>
          Your first code
          <br />
          is a minute away.
        </>
      }
      lede="Create an organization, get a starter project, and copy an API key. No setup call, no sales form."
      points={[
        'Email and password sign-in, no magic link to lose.',
        'Several organizations per account, with a switcher.',
        'Keys are shown once and stored only as a hash.',
      ]}
    >
      <p className="kicker">Create account</p>
      <h1>Start building</h1>
      <p className="auth-sub">You will be the owner of the first organization.</p>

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
