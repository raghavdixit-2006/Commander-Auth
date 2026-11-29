import type { FastifyRequest } from 'fastify';

export const SESSION_COOKIE_NAME = 'otpaas_session';

/** Reads the session cookie without pulling in a cookie plugin. */
export function readSessionToken(request: FastifyRequest): string | null {
  const header = request.headers.cookie;

  if (typeof header !== 'string' || header.length === 0) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator < 0) {
      continue;
    }

    if (part.slice(0, separator).trim() !== SESSION_COOKIE_NAME) {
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

function cookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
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
  return cookie(token, maxAgeSeconds, secure);
}

export function clearSessionCookie(secure: boolean): string {
  return cookie('', 0, secure);
}
