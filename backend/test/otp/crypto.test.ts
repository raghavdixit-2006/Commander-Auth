import { describe, expect, it } from 'vitest';
import { decryptPayload, encryptPayload } from '../../src/modules/otp/internal/crypto.js';

const KEY = 'ab'.repeat(32);
const OTHER_KEY = 'cd'.repeat(32);

describe('outbox payload encryption', () => {
  it('round-trips plaintext through AES-256-GCM', () => {
    const plaintext = JSON.stringify({ to: 'user@example.test', code: '123456' });

    const envelope = encryptPayload(plaintext, KEY);

    expect(envelope.startsWith('v1.')).toBe(true);
    expect(envelope).not.toContain('123456');
    expect(decryptPayload(envelope, KEY)).toBe(plaintext);
  });

  it('uses a fresh IV for every encryption', () => {
    expect(encryptPayload('same', KEY)).not.toBe(encryptPayload('same', KEY));
  });

  it('rejects a tampered ciphertext', () => {
    const envelope = encryptPayload('secret', KEY);
    const parts = envelope.split('.');
    const data = parts[3] ?? '';
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.${data.slice(0, -2)}AA`;

    expect(() => decryptPayload(tampered, KEY)).toThrow();
  });

  it('rejects the wrong key', () => {
    const envelope = encryptPayload('secret', KEY);

    expect(() => decryptPayload(envelope, OTHER_KEY)).toThrow();
  });

  it.each([
    ['empty', ''],
    ['unknown version', 'v2.a.b.c'],
    ['missing part', 'v1.a.b'],
    ['empty part', 'v1..b.c'],
  ])('rejects a %s envelope', (_label, envelope) => {
    expect(() => decryptPayload(envelope, KEY)).toThrow();
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => encryptPayload('secret', 'abcd')).toThrow();
  });
});
