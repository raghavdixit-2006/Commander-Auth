import Fastify, { type FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createOAuthStateCookieValue,
  exchangeOAuthCode,
  OAuthExchangeError,
  resolvePublicOrigin,
  verifyOAuthStateCookieValue,
} from '../../src/modules/accounts/internal/oauth.js';
import { createAccountsTestHarness } from './harness.js';

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function readCookiePair(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];

  for (const header of headers) {
    const pair = header.split(';', 1)[0]?.trim() ?? '';
    if (pair.startsWith(`${cookieName}=`)) {
      return pair;
    }
  }

  return '';
}

describe('OAuth helpers and origin resolution', () => {
  it('signs and verifies OAuth state cookies with expiry and provider checks', () => {
    const secret = 'oauth-cookie-signing-secret-with-plenty-of-length';
    const now = 1_700_000_000_000;
    const raw = createOAuthStateCookieValue(
      {
        provider: 'google',
        state: 'state-123',
        codeVerifier: 'verifier-abc',
        intent: 'signup',
        redirectUri: 'https://commander-auth.vercel.app/v1/console/auth/oauth/google/callback',
      },
      secret,
      now,
    );

    const valid = verifyOAuthStateCookieValue(raw, 'google', 'state-123', secret, now + 5_000);
    expect(valid?.intent).toBe('signup');
    expect(valid?.codeVerifier).toBe('verifier-abc');

    expect(verifyOAuthStateCookieValue(raw, 'github', 'state-123', secret, now + 5_000)).toBeNull();
    expect(verifyOAuthStateCookieValue(raw, 'google', 'wrong', secret, now + 5_000)).toBeNull();
    expect(
      verifyOAuthStateCookieValue(`${raw}tamper`, 'google', 'state-123', secret, now),
    ).toBeNull();
    expect(
      verifyOAuthStateCookieValue(raw, 'google', 'state-123', secret, now + 700_000),
    ).toBeNull();
  });

  it('honors trusted forwarded origin and rejects untrusted host headers', async () => {
    const app = Fastify();
    let trustedResult = '';
    let spoofedResult = '';

    app.get('/probe', async (request: FastifyRequest) => {
      trustedResult = resolvePublicOrigin(request, {
        publicUrl: 'https://commander-auth.vercel.app',
        trustedOrigins: ['https://commander-auth.vercel.app', 'http://localhost:5173'],
      });
      spoofedResult = resolvePublicOrigin(request, {
        publicUrl: 'https://commander-auth.vercel.app',
        trustedOrigins: ['https://commander-auth.vercel.app'],
      });
      return { ok: true };
    });

    await app.inject({
      method: 'GET',
      url: '/probe',
      headers: {
        'x-forwarded-host': 'localhost:5173',
        'x-forwarded-proto': 'http',
      },
    });

    expect(trustedResult).toBe('http://localhost:5173');
    expect(spoofedResult).toBe('https://commander-auth.vercel.app');
    await app.close();
  });

  it('exchanges Google code with PKCE and rejects unverified Google emails', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url);

      if (target === 'https://oauth2.googleapis.com/token') {
        expect(String(init?.body)).toContain('code_verifier=pkce-verifier');
        return jsonResponse(200, { access_token: 'google-access-token' });
      }

      if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return jsonResponse(200, {
          sub: 'google-sub-42',
          email: 'ada@example.com',
          email_verified: true,
          name: 'Ada Lovelace',
        });
      }

      throw new Error(`Unexpected URL: ${target}`);
    });

    const profile = await exchangeOAuthCode({
      provider: 'google',
      credentials: { clientId: 'cid', clientSecret: 'csec' },
      code: 'auth-code',
      redirectUri: 'https://commander-auth.vercel.app/v1/console/auth/oauth/google/callback',
      codeVerifier: 'pkce-verifier',
      fetchImpl: fetchMock,
    });

    expect(profile).toEqual({
      provider: 'google',
      providerUserId: 'google-sub-42',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
    });

    const unverifiedFetch = vi.fn<typeof fetch>(async (url) => {
      if (String(url).includes('token')) {
        return jsonResponse(200, { access_token: 'google-access-token' });
      }

      return jsonResponse(200, {
        sub: 'google-sub-42',
        email: 'unverified@example.com',
        email_verified: false,
      });
    });

    await expect(
      exchangeOAuthCode({
        provider: 'google',
        credentials: { clientId: 'cid', clientSecret: 'csec' },
        code: 'auth-code',
        redirectUri: 'https://commander-auth.vercel.app/v1/console/auth/oauth/google/callback',
        codeVerifier: 'pkce-verifier',
        fetchImpl: unverifiedFetch,
      }),
    ).rejects.toBeInstanceOf(OAuthExchangeError);
  });

  it('uses verified primary email from GitHub /user/emails when profile email is private', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const target = String(url);

      if (target === 'https://github.com/login/oauth/access_token') {
        return jsonResponse(200, { access_token: 'gh-token' });
      }

      if (target === 'https://api.github.com/user') {
        return jsonResponse(200, {
          id: 987654,
          login: 'octocat',
          name: null,
          email: null,
        });
      }

      if (target === 'https://api.github.com/user/emails') {
        return jsonResponse(200, [
          { email: 'unverified@example.com', primary: false, verified: false },
          { email: 'primary-verified@example.com', primary: true, verified: true },
        ]);
      }

      throw new Error(`Unexpected URL: ${target}`);
    });

    const profile = await exchangeOAuthCode({
      provider: 'github',
      credentials: { clientId: 'gh-id', clientSecret: 'gh-sec' },
      code: 'gh-code',
      redirectUri: 'https://commander-auth.vercel.app/v1/console/auth/oauth/github/callback',
      codeVerifier: 'unused',
      fetchImpl: fetchMock,
    });

    expect(profile).toEqual({
      provider: 'github',
      providerUserId: '987654',
      email: 'primary-verified@example.com',
      name: 'octocat',
    });
  });
});

describe('OAuth console auth routes', () => {
  const appsToClose: Array<{ close(): Promise<void> }> = [];

  afterEach(async () => {
    while (appsToClose.length > 0) {
      await appsToClose.pop()?.close();
    }
  });

  it('reports configured providers and redirects cleanly when unconfigured', async () => {
    const harness = await createAccountsTestHarness({
      oauth: {
        publicUrl: 'https://commander-auth.vercel.app',
        trustedOrigins: ['https://commander-auth.vercel.app'],
        google: { clientId: 'google-cid', clientSecret: 'google-secret' },
      },
    });
    appsToClose.push(harness.app);

    const providers = await harness.app.inject({
      method: 'GET',
      url: '/v1/console/auth/providers',
    });
    expect(providers.statusCode).toBe(200);
    expect(providers.json()).toEqual({
      google: true,
      github: false,
      signupEnabled: true,
    });

    const githubStart = await harness.app.inject({
      method: 'GET',
      url: '/v1/console/auth/oauth/github?intent=signup',
    });
    expect(githubStart.statusCode).toBe(302);
    expect(githubStart.headers.location).toBe(
      'https://commander-auth.vercel.app/signup?oauth_error=GitHub+sign-in+is+not+configured+yet.',
    );
  });

  it('provisions a first-time Google user + default workspace and links returning GitHub sign-in', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const target = String(url);

      if (target === 'https://oauth2.googleapis.com/token') {
        return jsonResponse(200, { access_token: 'google-token' });
      }

      if (target === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return jsonResponse(200, {
          sub: 'g-100',
          email: 'ada@example.com',
          email_verified: true,
          name: 'Ada Lovelace',
        });
      }

      if (target === 'https://github.com/login/oauth/access_token') {
        return jsonResponse(200, { access_token: 'gh-token' });
      }

      if (target === 'https://api.github.com/user') {
        return jsonResponse(200, {
          id: 200,
          login: 'ada',
          name: 'Ada Lovelace',
          email: 'ada@example.com',
        });
      }

      if (target === 'https://api.github.com/user/emails') {
        return jsonResponse(200, [{ email: 'ada@example.com', primary: true, verified: true }]);
      }

      throw new Error(`Unexpected fetch URL: ${target}`);
    });

    const harness = await createAccountsTestHarness({
      oauth: {
        publicUrl: 'https://commander-auth.vercel.app',
        trustedOrigins: ['https://commander-auth.vercel.app'],
        google: { clientId: 'google-cid', clientSecret: 'google-secret' },
        github: { clientId: 'github-cid', clientSecret: 'github-secret' },
        fetchImpl: fetchMock,
      },
    });
    appsToClose.push(harness.app);

    const startGoogle = await harness.app.inject({
      method: 'GET',
      url: '/v1/console/auth/oauth/google?intent=signup',
    });
    expect(startGoogle.statusCode).toBe(302);
    const authorizeLocation = new URL(String(startGoogle.headers.location));
    expect(authorizeLocation.origin).toBe('https://accounts.google.com');
    const googleState = authorizeLocation.searchParams.get('state') ?? '';
    const stateCookie = readCookiePair(startGoogle.headers['set-cookie'], 'cauth_oauth_state');
    expect(stateCookie).toContain('cauth_oauth_state=');

    const googleCallback = await harness.app.inject({
      method: 'GET',
      url: `/v1/console/auth/oauth/google/callback?code=g-code-1&state=${encodeURIComponent(googleState)}`,
      headers: { cookie: stateCookie },
    });

    expect(googleCallback.statusCode).toBe(302);
    expect(googleCallback.headers.location).toBe('https://commander-auth.vercel.app/dashboard/');
    const sessionCookie = readCookiePair(googleCallback.headers['set-cookie'], 'cauth_session');
    expect(sessionCookie).toContain('cauth_session=');
    expect(harness.store.users.size).toBe(1);
    expect(harness.store.organizations.size).toBe(1);
    const org = Array.from(harness.store.organizations.values())[0];
    expect(org?.companyName).toBe("Ada Lovelace's Workspace");
    expect(harness.store.defaultProjectsCreated).toHaveLength(1);
    expect(harness.store.oauthAccounts).toHaveLength(1);

    // Same email signing in via GitHub links to the existing user and reuses their workspace.
    const startGithub = await harness.app.inject({
      method: 'GET',
      url: '/v1/console/auth/oauth/github?intent=login',
    });
    const githubLocation = new URL(String(startGithub.headers.location));
    const githubState = githubLocation.searchParams.get('state') ?? '';
    const githubCookie = readCookiePair(startGithub.headers['set-cookie'], 'cauth_oauth_state');

    const githubCallback = await harness.app.inject({
      method: 'GET',
      url: `/v1/console/auth/oauth/github/callback?code=gh-code-1&state=${encodeURIComponent(githubState)}`,
      headers: { cookie: githubCookie },
    });

    expect(githubCallback.statusCode).toBe(302);
    expect(githubCallback.headers.location).toBe('https://commander-auth.vercel.app/dashboard/');
    expect(harness.store.users.size).toBe(1);
    expect(harness.store.organizations.size).toBe(1);
    expect(harness.store.oauthAccounts).toHaveLength(2);
  });

  it('redirects back to the originating page with oauth_error when state validation fails', async () => {
    const harness = await createAccountsTestHarness({
      oauth: {
        publicUrl: 'https://commander-auth.vercel.app',
        google: { clientId: 'google-cid', clientSecret: 'google-secret' },
      },
    });
    appsToClose.push(harness.app);

    const badCallback = await harness.app.inject({
      method: 'GET',
      url: '/v1/console/auth/oauth/google/callback?code=abc&state=tampered',
    });

    expect(badCallback.statusCode).toBe(302);
    expect(badCallback.headers.location).toContain(
      'https://commander-auth.vercel.app/login?oauth_error=',
    );
  });
});
