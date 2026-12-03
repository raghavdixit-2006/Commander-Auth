import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cookie-authenticated requests need CSRF protection. `SameSite=Lax` already
 * stops cross-site form posts, but checking `Origin` as well closes the gap for
 * older browsers and misconfigured proxies.
 *
 * Requests without an `Origin` header are not browser cross-site requests, so
 * they pass. A browser always sends `Origin` on POST/PATCH/DELETE.
 */
export function assertTrustedOrigin(request: FastifyRequest): void {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return;
  }

  const origin = request.headers.origin;

  if (typeof origin !== 'string' || origin.length === 0) {
    return;
  }

  let host: string;

  try {
    host = new URL(origin).host;
  } catch {
    throw invalidOrigin();
  }

  const requestHost = request.headers.host;

  if (typeof requestHost === 'string' && host === requestHost) {
    return;
  }

  throw invalidOrigin();
}

function invalidOrigin(): AppError {
  return new AppError({
    status: 403,
    code: 'INVALID_ORIGIN',
    message: 'This request came from an untrusted origin.',
  });
}
