import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Serialized as `v1.<iv>.<tag>.<ciphertext>`, each part base64url.
 *
 * The version prefix makes a future key or algorithm change possible without
 * guessing at the format of existing rows.
 */
export function encryptPayload(plaintext: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');

  if (key.length !== 32) {
    throw new Error('OTP encryption key must be 32 bytes');
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptPayload(envelope: string, keyHex: string): string {
  const parts = envelope.split('.');
  const [version, ivPart, tagPart, dataPart] = parts;

  if (parts.length !== 4 || version !== ENVELOPE_VERSION || !ivPart || !tagPart || !dataPart) {
    throw new Error('Unsupported encrypted payload envelope');
  }

  const key = Buffer.from(keyHex, 'hex');

  if (key.length !== 32) {
    throw new Error('OTP encryption key must be 32 bytes');
  }

  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');

  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Malformed encrypted payload envelope');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);

  // GCM authenticates the ciphertext; a tampered or truncated payload throws
  // here rather than returning garbage.
  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
