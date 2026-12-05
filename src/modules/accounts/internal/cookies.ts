import type { FastifyRequest } from 'fastify';

export const SESSION_COOKIE_NAME = 'cauth_session';
export const OAUTH_STATE_COOKIE_NAME = 'cauth_oauth_state';
const OAUTH_COOKIE_PATH = '/v1/console/auth/oauth';

/** Reads a named cookie from the incoming `Cookie` header without pulling in a plugin. */
export function readCookie(request: FastifyRequest, cookieName: string): string | null {
  const header = request.headers.cookie;

  if (typeof header !== 'string' || header.length === 0) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator < 0) {
      continue;
    }

    if (part.slice(0, separator).trim() !== cookieName) {
      continue;
    }

    const value = part.slice(separator + 1).trim();

    if (value.length === 0) {
      return null;
    }

    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }

  return null;
}

/** Reads the session cookie without pulling in a cookie plugin. */
export function readSessionToken(request: FastifyRequest): string | null {
  return readCookie(request, SESSION_COOKIE_NAME);
}

function buildCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
  path: string,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];

  if (secure) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return buildCookie(SESSION_COOKIE_NAME, token, maxAgeSeconds, secure, '/');
}

export function clearSessionCookie(secure: boolean): string {
  return buildCookie(SESSION_COOKIE_NAME, '', 0, secure, '/');
}

export function oauthStateCookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  return buildCookie(OAUTH_STATE_COOKIE_NAME, value, maxAgeSeconds, secure, OAUTH_COOKIE_PATH);
}

export function clearOAuthStateCookie(secure: boolean): string {
  return buildCookie(OAUTH_STATE_COOKIE_NAME, '', 0, secure, OAUTH_COOKIE_PATH);
}
