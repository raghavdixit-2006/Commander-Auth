import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { OAuthProvider } from './schema.js';

export type OAuthIntent = 'login' | 'signup';

export interface OAuthProviderCredentials {
  clientId: string;
  clientSecret: string;
}

export interface OAuthConfig {
  stateSecret: string;
  publicUrl?: string;
  trustedOrigins?: readonly string[];
  google?: OAuthProviderCredentials;
  github?: OAuthProviderCredentials;
  fetchImpl?: typeof fetch;
}

export interface OAuthStatePayload {
  provider: OAuthProvider;
  state: string;
  codeVerifier: string;
  intent: OAuthIntent;
  redirectUri: string;
  exp: number;
}

export interface OAuthUserProfile {
  provider: OAuthProvider;
  providerUserId: string;
  email: string;
  name: string;
}

const OAUTH_TIMEOUT_MS = 10_000;
export const OAUTH_STATE_TTL_SECONDS = 600;

export function parseOAuthProvider(raw: string): OAuthProvider | null {
  return raw === 'google' || raw === 'github' ? raw : null;
}

export function parseOAuthIntent(raw: unknown): OAuthIntent {
  return raw === 'signup' ? 'signup' : 'login';
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;

  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.split(',', 1)[0]?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves the browser-facing origin for OAuth redirect URIs behind proxies.
 *
 * When `trustedOrigins` is populated, only an exact matching origin (or explicit
 * `publicUrl`) is accepted so an untrusted Host header cannot steer callbacks.
 */
export function resolvePublicOrigin(
  request: FastifyRequest,
  options: { publicUrl?: string; trustedOrigins?: readonly string[] },
): string {
  const host =
    firstHeaderValue(request.headers['x-forwarded-host']) ?? firstHeaderValue(request.headers.host);
  const protoHeader = firstHeaderValue(request.headers['x-forwarded-proto']);
  const protocol =
    protoHeader === 'https' || protoHeader === 'http' ? protoHeader : request.protocol;

  let candidate: string | null = null;

  if (host && (protocol === 'http' || protocol === 'https')) {
    try {
      const parsed = new URL(`${protocol}://${host}`);
      if (parsed.username === '' && parsed.password === '') {
        candidate = parsed.origin;
      }
    } catch {
      candidate = null;
    }
  }

  const trusted = options.trustedOrigins ?? [];

  if (trusted.length > 0) {
    if (candidate !== null && trusted.includes(candidate)) {
      return candidate;
    }

    return options.publicUrl ?? trusted[0] ?? 'http://localhost:5173';
  }

  return options.publicUrl ?? candidate ?? 'http://localhost:5173';
}

function signDigest(secret: string, encodedPayload: string): string {
  return createHmac('sha256', secret).update(encodedPayload, 'utf8').digest('base64url');
}

export function createOAuthStateCookieValue(
  input: Omit<OAuthStatePayload, 'exp'>,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const payload: OAuthStatePayload = {
    ...input,
    exp: nowMs + OAUTH_STATE_TTL_SECONDS * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signDigest(secret, encoded);
  return `${encoded}.${sig}`;
}

export function verifyOAuthStateCookieValue(
  rawCookie: string | null,
  expectedProvider: OAuthProvider,
  expectedState: string,
  secret: string,
  nowMs: number = Date.now(),
): OAuthStatePayload | null {
  if (!rawCookie || expectedState.length === 0) {
    return null;
  }

  const dot = rawCookie.indexOf('.');

  if (dot <= 0 || dot === rawCookie.length - 1) {
    return null;
  }

  const encoded = rawCookie.slice(0, dot);
  const signature = rawCookie.slice(dot + 1);
  const expectedSig = signDigest(secret, encoded);

  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');

  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const candidate = parsed as Partial<OAuthStatePayload>;

  if (
    candidate.provider !== expectedProvider ||
    typeof candidate.state !== 'string' ||
    typeof candidate.codeVerifier !== 'string' ||
    typeof candidate.redirectUri !== 'string' ||
    typeof candidate.exp !== 'number' ||
    candidate.exp <= nowMs
  ) {
    return null;
  }

  const stateA = Buffer.from(candidate.state, 'utf8');
  const stateB = Buffer.from(expectedState, 'utf8');

  if (stateA.length !== stateB.length || !timingSafeEqual(stateA, stateB)) {
    return null;
  }

  return {
    provider: candidate.provider,
    state: candidate.state,
    codeVerifier: candidate.codeVerifier,
    intent: candidate.intent === 'signup' ? 'signup' : 'login',
    redirectUri: candidate.redirectUri,
    exp: candidate.exp,
  };
}

export function generateOAuthAuthorization(input: {
  provider: OAuthProvider;
  credentials: OAuthProviderCredentials;
  redirectUri: string;
}): { authorizeUrl: string; state: string; codeVerifier: string } {
  const state = randomBytes(24).toString('base64url');
  const codeVerifier = randomBytes(32).toString('base64url');

  if (input.provider === 'google') {
    const codeChallenge = createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
    const params = new URLSearchParams({
      client_id: input.credentials.clientId,
      redirect_uri: input.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });

    return {
      authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
      codeVerifier,
    };
  }

  const params = new URLSearchParams({
    client_id: input.credentials.clientId,
    redirect_uri: input.redirectUri,
    scope: 'read:user user:email',
    state,
  });

  return {
    authorizeUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
    state,
    codeVerifier,
  };
}

export class OAuthExchangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthExchangeError';
  }
}

export async function exchangeOAuthCode(input: {
  provider: OAuthProvider;
  credentials: OAuthProviderCredentials;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthUserProfile> {
  const fetchFn = input.fetchImpl ?? fetch;

  if (input.provider === 'google') {
    return exchangeGoogleCode({ ...input, fetchFn });
  }

  return exchangeGitHubCode({ ...input, fetchFn });
}

async function exchangeGoogleCode(input: {
  credentials: OAuthProviderCredentials;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchFn: typeof fetch;
}): Promise<OAuthUserProfile> {
  const tokenResponse = await input.fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    body: new URLSearchParams({
      code: input.code,
      client_id: input.credentials.clientId,
      client_secret: input.credentials.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: input.codeVerifier,
    }),
  });

  if (!tokenResponse.ok) {
    throw new OAuthExchangeError('Google sign-in failed while exchanging authorization code.');
  }

  const tokenData = (await tokenResponse.json().catch(() => ({}))) as {
    access_token?: unknown;
  };

  if (typeof tokenData.access_token !== 'string' || tokenData.access_token.length === 0) {
    throw new OAuthExchangeError('Google did not return an access token.');
  }

  const userResponse = await input.fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {
      authorization: `Bearer ${tokenData.access_token}`,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
  });

  if (!userResponse.ok) {
    throw new OAuthExchangeError('Could not load your Google profile.');
  }

  const profile = (await userResponse.json().catch(() => ({}))) as {
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
  };

  if (
    typeof profile.sub !== 'string' ||
    profile.sub.length === 0 ||
    typeof profile.email !== 'string' ||
    profile.email.length === 0 ||
    profile.email_verified !== true
  ) {
    throw new OAuthExchangeError('Your Google account must have a verified email address.');
  }

  const fallbackName = profile.email.split('@')[0] || 'Google user';
  const name =
    typeof profile.name === 'string' && profile.name.trim().length > 0
      ? profile.name.trim().slice(0, 120)
      : fallbackName;

  return {
    provider: 'google',
    providerUserId: profile.sub,
    email: profile.email,
    name,
  };
}

async function exchangeGitHubCode(input: {
  credentials: OAuthProviderCredentials;
  code: string;
  redirectUri: string;
  fetchFn: typeof fetch;
}): Promise<OAuthUserProfile> {
  const tokenResponse = await input.fetchFn('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    body: new URLSearchParams({
      code: input.code,
      client_id: input.credentials.clientId,
      client_secret: input.credentials.clientSecret,
      redirect_uri: input.redirectUri,
    }),
  });

  if (!tokenResponse.ok) {
    throw new OAuthExchangeError('GitHub sign-in failed while exchanging authorization code.');
  }

  const tokenData = (await tokenResponse.json().catch(() => ({}))) as {
    access_token?: unknown;
    error?: unknown;
  };

  if (typeof tokenData.access_token !== 'string' || tokenData.access_token.length === 0) {
    throw new OAuthExchangeError('GitHub did not return an access token.');
  }

  const authHeaders = {
    authorization: `Bearer ${tokenData.access_token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'Commander-Auth',
  };

  const [userResponse, emailsResponse] = await Promise.all([
    input.fetchFn('https://api.github.com/user', {
      headers: authHeaders,
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    }),
    input.fetchFn('https://api.github.com/user/emails', {
      headers: authHeaders,
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    }),
  ]);

  if (!userResponse.ok || !emailsResponse.ok) {
    throw new OAuthExchangeError('Could not load your GitHub profile and verified email.');
  }

  const user = (await userResponse.json().catch(() => ({}))) as {
    id?: unknown;
    name?: unknown;
    login?: unknown;
  };
  const emails = (await emailsResponse.json().catch(() => [])) as Array<{
    email?: unknown;
    primary?: unknown;
    verified?: unknown;
  }>;

  if (typeof user.id !== 'number' && typeof user.id !== 'string') {
    throw new OAuthExchangeError('GitHub profile response is missing a user ID.');
  }

  const verifiedEmails = Array.isArray(emails)
    ? emails.filter(
        (entry): entry is { email: string; primary?: unknown; verified: true } =>
          typeof entry.email === 'string' && entry.email.length > 0 && entry.verified === true,
      )
    : [];

  const chosen = verifiedEmails.find((entry) => entry.primary === true) ?? verifiedEmails[0];

  if (!chosen) {
    throw new OAuthExchangeError('Your GitHub account must have a verified email address.');
  }

  const fallbackName =
    typeof user.login === 'string' && user.login.trim().length > 0
      ? user.login.trim()
      : chosen.email.split('@')[0] || 'GitHub user';
  const name =
    typeof user.name === 'string' && user.name.trim().length > 0
      ? user.name.trim().slice(0, 120)
      : fallbackName.slice(0, 120);

  return {
    provider: 'github',
    providerUserId: String(user.id),
    email: chosen.email,
    name,
  };
}
