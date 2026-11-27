import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type ApiKeyEnvironment = 'live' | 'test';

export interface ParsedApiKey {
  environment: ApiKeyEnvironment;
  publicIdentifier: string;
  secret: string;
}

export interface GeneratedApiKey extends ParsedApiKey {
  /** The full key. Shown to the operator once and never stored. */
  key: string;
}

/**
 * `otpaas_<env>_<16 hex public id>_<64 hex secret>`
 *
 * Hex keeps the alphabet to `[0-9a-f]`, so the `_` separators are unambiguous
 * and parsing needs no custom base32 encoder. 256 bits of secret entropy means
 * a fast keyed hash is appropriate here — this is not a human password.
 */
const API_KEY_PATTERN = /^otpaas_(live|test)_([0-9a-f]{16})_([0-9a-f]{64})$/;

export function generateApiKey(environment: ApiKeyEnvironment = 'live'): GeneratedApiKey {
  const publicIdentifier = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('hex');

  return {
    key: `otpaas_${environment}_${publicIdentifier}_${secret}`,
    environment,
    publicIdentifier,
    secret,
  };
}

export function parseApiKey(raw: string): ParsedApiKey | null {
  const match = API_KEY_PATTERN.exec(raw);

  if (!match) {
    return null;
  }

  return {
    environment: match[1] as ApiKeyEnvironment,
    publicIdentifier: match[2] as string,
    secret: match[3] as string,
  };
}

/**
 * Keyed hash of the secret. The pepper lives in the environment, so a stolen
 * database dump alone cannot be turned back into usable keys.
 */
export function hashSecret(pepper: string, secret: string): string {
  return createHmac('sha256', pepper).update(secret, 'utf8').digest('hex');
}

/** Constant-time comparison. Length is public, so an early length check is safe. */
export function secretsMatch(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');

  if (a.length !== b.length) {
    return false;
  }

  return timingSafeEqual(a, b);
}

/**
 * Burn roughly the same work as a real comparison when the key is unknown, so
 * response time does not reveal whether a public identifier exists.
 */
export function dummyCompare(pepper: string): void {
  secretsMatch(hashSecret(pepper, 'dummy-secret'), '0'.repeat(64));
}
