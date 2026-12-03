import { describe, expect, it } from 'vitest';
import {
  dummyCompare,
  generateApiKey,
  hashSecret,
  parseApiKey,
  secretsMatch,
} from '../../src/modules/auth/internal/keys.js';

const PEPPER = 'test-pepper-with-at-least-32-characters';

describe('api keys', () => {
  it('generates a parseable key with the documented format', () => {
    const generated = generateApiKey('live');

    expect(generated.key).toMatch(/^cauth_live_[0-9a-f]{16}_[0-9a-f]{64}$/);
    expect(parseApiKey(generated.key)).toEqual({
      environment: 'live',
      publicIdentifier: generated.publicIdentifier,
      secret: generated.secret,
    });
  });

  it('supports the test environment', () => {
    expect(generateApiKey('test').key).toMatch(/^cauth_test_/);
  });

  it('generates a different key each time', () => {
    expect(generateApiKey().key).not.toBe(generateApiKey().key);
  });

  it.each([
    ['empty', ''],
    ['wrong prefix', `cauthish_live_0123456789abcdef_${'a'.repeat(64)}`],
    ['unknown environment', `cauth_staging_0123456789abcdef_${'a'.repeat(64)}`],
    ['short public id', `cauth_live_abc_${'a'.repeat(64)}`],
    ['short secret', 'cauth_live_0123456789abcdef_abc'],
    ['non-hex secret', `cauth_live_0123456789abcdef_${'z'.repeat(64)}`],
    ['trailing junk', `${generateApiKey().key}x`],
  ])('rejects a %s key', (_label, raw) => {
    expect(parseApiKey(raw)).toBeNull();
  });

  it('hashes deterministically and depends on the pepper', () => {
    const secret = 'a'.repeat(64);

    expect(hashSecret(PEPPER, secret)).toBe(hashSecret(PEPPER, secret));
    expect(hashSecret(PEPPER, secret)).not.toBe(hashSecret(`${PEPPER}-other`, secret));
    expect(hashSecret(PEPPER, secret)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('compares secrets in constant time without throwing on length mismatch', () => {
    expect(secretsMatch('abc', 'abc')).toBe(true);
    expect(secretsMatch('abc', 'abd')).toBe(false);
    expect(secretsMatch('abc', 'abcd')).toBe(false);
  });

  it('runs a dummy comparison without throwing', () => {
    expect(() => dummyCompare(PEPPER)).not.toThrow();
  });
});
