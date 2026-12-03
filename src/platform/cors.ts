import cors from '@fastify/cors';
import type { FastifyBaseLogger } from 'fastify';
import { ConfigError } from './config.js';
import type { AppInstance } from './fastify.js';

/**
 * Cross-origin access for a separately hosted console.
 *
 * The allowlist is explicit. There is no `*` mode: a tenant console is a known
 * deployment, so reflecting any origin would only widen the browser attack
 * surface. A leading wildcard label is supported for provider preview domains
 * such as `https://*.preview.example.com`.
 */
const ORIGIN_PATTERN =
  /^https?:\/\/(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;

export const CORS_METHODS = ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] as const;

/** Headers the console and API clients may send. */
export const CORS_ALLOWED_HEADERS = [
  'authorization',
  'content-type',
  'idempotency-key',
  'x-api-key',
] as const;

/** Response headers a browser script may read. */
export const CORS_EXPOSED_HEADERS = ['retry-after', 'x-request-id'] as const;

/**
 * Parses a comma-separated allowlist and fails startup on a malformed entry.
 * Silent non-matching is worse: the console would fail in the browser with no
 * server-side clue.
 */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (raw === undefined) {
    return [];
  }

  const origins = raw
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter((origin) => origin.length > 0);

  const invalid = origins.filter((origin) => !ORIGIN_PATTERN.test(origin));

  if (invalid.length > 0) {
    throw new ConfigError([
      `  - CORS_ALLOWED_ORIGINS: invalid origin(s): ${invalid.join(', ')}. ` +
        'Use scheme://host[:port], for example https://app.example.com or https://*.preview.example.com.',
    ]);
  }

  return origins;
}

export function isOriginAllowed(origin: string, allowed: readonly string[]): boolean {
  const candidate = origin.trim().toLowerCase();

  return allowed.some((pattern) => {
    if (!pattern.includes('*')) {
      return pattern === candidate;
    }

    const [patternScheme, patternHost] = pattern.split('://');
    const [candidateScheme, candidateHost] = candidate.split('://');

    if (patternScheme !== candidateScheme || !patternHost?.startsWith('*.') || !candidateHost) {
      return false;
    }

    const suffix = patternHost.slice(1);

    return candidateHost.endsWith(suffix) && candidateHost.length > suffix.length;
  });
}

export async function registerCors<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  allowedOrigins: readonly string[],
): Promise<void> {
  if (allowedOrigins.length === 0) {
    return;
  }

  await app.register(cors, {
    origin: (origin, callback) => {
      // Same-origin and non-browser callers send no Origin header. They need no
      // CORS headers, and reflecting an absent origin would be meaningless.
      if (!origin) {
        callback(null, false);
        return;
      }

      callback(null, isOriginAllowed(origin, allowedOrigins));
    },
    methods: [...CORS_METHODS],
    allowedHeaders: [...CORS_ALLOWED_HEADERS],
    exposedHeaders: [...CORS_EXPOSED_HEADERS],
    // Preflight results can be cached for ten minutes. The allowlist changes
    // only on deploy, so this cuts preflight chatter without hiding updates.
    maxAge: 600,
    // The console uses a bearer token, never cookies. Credentials stay off so
    // the browser will not attach ambient auth to these requests.
    credentials: false,
  });
}
