// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthScreen } from '../src/console/AuthScreen.js';
import { LoginPage, SignupPage } from '../src/site/AuthPages.js';

let root: Root | null = null;
let container: HTMLDivElement;
const originalLocation = window.location;

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function renderPage(element: ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(element);
  });
}

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);

  await act(async () => {
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitForm(form: HTMLFormElement): Promise<void> {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  window.history.replaceState(null, '', '/');
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => jsonResponse(401, { code: 'UNAUTHORIZED' })),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('auth pages OAuth & signup OTP verification', () => {
  it('renders Google and GitHub buttons on LoginPage and consumes ?oauth_error', async () => {
    window.history.replaceState(
      null,
      '',
      '/login?oauth_error=Google+account+email+is+not+verified.',
    );

    await renderPage(<LoginPage />);

    const googleLink = container.querySelector<HTMLAnchorElement>('.oauth-button--google');
    const githubLink = container.querySelector<HTMLAnchorElement>('.oauth-button--github');
    const formError = container.querySelector<HTMLElement>('#formError');

    expect(googleLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/google?intent=login');
    expect(githubLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/github?intent=login');
    expect(formError?.hidden).toBe(false);
    expect(formError?.textContent).toBe('Google account email is not verified.');
    expect(window.location.search).toBe('');
  });

  it('renders Google and GitHub buttons on SignupPage and guides through email OTP verification', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/signup');

    const assignMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: 'http://localhost/signup',
        pathname: '/signup',
        search: '',
        hash: '',
        assign: assignMock,
      },
    });

    const authRequests: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);

      if (url === '/v1/console/auth/signup') {
        authRequests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return jsonResponse(202, {
          status: 'VERIFICATION_REQUIRED',
          verificationId: '00000000-0000-4000-8000-000000000123',
          email: 'ada@example.com',
          expiresAt: '2026-12-01T10:05:00.000Z',
          resendCooldownSeconds: 2,
          maxAttempts: 5,
          maxResends: 3,
        });
      }

      if (url === '/v1/console/auth/signup/resend') {
        authRequests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return jsonResponse(200, {
          status: 'VERIFICATION_REQUIRED',
          verificationId: '00000000-0000-4000-8000-000000000123',
          email: 'ada@example.com',
          expiresAt: '2026-12-01T10:10:00.000Z',
          resendCooldownSeconds: 2,
          maxAttempts: 5,
          maxResends: 3,
        });
      }

      if (url === '/v1/console/auth/signup/verify') {
        authRequests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return jsonResponse(201, { user: { id: 'u1' } });
      }

      return jsonResponse(401, { code: 'UNAUTHORIZED' });
    });
    vi.stubGlobal('fetch', fetchMock);

    await renderPage(<SignupPage />);

    const googleLink = container.querySelector<HTMLAnchorElement>('.oauth-button--google');
    const githubLink = container.querySelector<HTMLAnchorElement>('.oauth-button--github');
    expect(googleLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/google?intent=signup');
    expect(githubLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/github?intent=signup');

    await setInputValue(container.querySelector('#name') as HTMLInputElement, 'Ada Lovelace');
    await setInputValue(
      container.querySelector('#companyName') as HTMLInputElement,
      'Analytical Engine Co',
    );
    await setInputValue(container.querySelector('#email') as HTMLInputElement, 'ada@example.com');
    await setInputValue(
      container.querySelector('#password') as HTMLInputElement,
      'Correct-Horse-Battery-99',
    );
    await submitForm(container.querySelector('#signupForm') as HTMLFormElement);

    expect(authRequests[0]).toEqual({
      url: '/v1/console/auth/signup',
      body: {
        name: 'Ada Lovelace',
        companyName: 'Analytical Engine Co',
        email: 'ada@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });

    const verifyForm = container.querySelector<HTMLFormElement>('#verifySignupForm');
    const otpInput = container.querySelector<HTMLInputElement>('#verifyCode');
    const resendButton = container.querySelector<HTMLButtonElement>('.button-secondary');

    expect(verifyForm).not.toBeNull();
    expect(otpInput).not.toBeNull();
    expect(container.textContent).toContain('ada@example.com');
    expect(resendButton?.disabled).toBe(true);
    expect(resendButton?.textContent).toBe('Resend code in 2s');

    // Advance 2 seconds so the resend button unlocks.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(resendButton?.disabled).toBe(false);
    expect(resendButton?.textContent).toBe('Resend code');

    await act(async () => {
      resendButton?.click();
    });

    expect(authRequests[1]).toEqual({
      url: '/v1/console/auth/signup/resend',
      body: { verificationId: '00000000-0000-4000-8000-000000000123' },
    });

    // Strip non-digit characters cleanly when typing/pasting into the OTP field.
    await setInputValue(otpInput as HTMLInputElement, '12a-34 56');
    expect(otpInput?.value).toBe('123456');

    await submitForm(verifyForm as HTMLFormElement);

    expect(authRequests[2]).toEqual({
      url: '/v1/console/auth/signup/verify',
      body: {
        verificationId: '00000000-0000-4000-8000-000000000123',
        code: '123456',
      },
    });
    expect(assignMock).toHaveBeenCalledWith('/dashboard/');
  });

  it('allows going back to change signup email while keeping form inputs', async () => {
    window.history.replaceState(null, '', '/signup');
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        if (String(input) === '/v1/console/auth/signup') {
          return jsonResponse(202, {
            status: 'VERIFICATION_REQUIRED',
            verificationId: '00000000-0000-4000-8000-000000000456',
            email: 'typo@example.com',
            expiresAt: '2026-12-01T10:05:00.000Z',
            resendCooldownSeconds: 30,
            maxAttempts: 5,
            maxResends: 3,
          });
        }

        return jsonResponse(401, { code: 'UNAUTHORIZED' });
      }),
    );

    await renderPage(<SignupPage />);

    await setInputValue(container.querySelector('#name') as HTMLInputElement, 'Grace');
    await setInputValue(container.querySelector('#companyName') as HTMLInputElement, 'Compiler');
    await setInputValue(container.querySelector('#email') as HTMLInputElement, 'typo@example.com');
    await setInputValue(
      container.querySelector('#password') as HTMLInputElement,
      'Correct-Horse-Battery-99',
    );
    await submitForm(container.querySelector('#signupForm') as HTMLFormElement);

    const changeEmailBtn = container.querySelector<HTMLButtonElement>('.button-link');
    expect(changeEmailBtn?.textContent).toBe('Use a different email');

    await act(async () => {
      changeEmailBtn?.click();
    });

    expect(container.querySelector('#signupForm')).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>('#email')?.value).toBe('typo@example.com');
  });

  it('renders Google and GitHub buttons and oauth_error on Console AuthScreen', async () => {
    window.history.replaceState(null, '', '/dashboard/?oauth_error=Sign-in+was+cancelled.');

    await renderPage(
      <AuthScreen
        sessionNotice=""
        keyNotice=""
        openKey={false}
        onSessionLogin={async () => null}
        onKeyLogin={async () => null}
      />,
    );

    const googleLink = container.querySelector<HTMLAnchorElement>('.oauth-button--google');
    const githubLink = container.querySelector<HTMLAnchorElement>('.oauth-button--github');
    const sessionError = container.querySelector<HTMLElement>('#sessionError');

    expect(googleLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/google?intent=login');
    expect(githubLink?.getAttribute('href')).toBe('/v1/console/auth/oauth/github?intent=login');
    expect(sessionError?.hidden).toBe(false);
    expect(sessionError?.textContent).toBe('Sign-in was cancelled.');
    expect(window.location.search).toBe('');
  });
});
