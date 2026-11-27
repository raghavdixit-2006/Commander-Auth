import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const OTP_CODE_LENGTH = 6;

/**
 * `randomInt` is backed by the CSPRNG and rejects modulo bias internally.
 * One call per digit, so leading zeros are preserved.
 */
export function generateOtpCode(length: number = OTP_CODE_LENGTH): string {
  let code = '';

  for (let index = 0; index < length; index += 1) {
    code += randomInt(0, 10).toString();
  }

  return code;
}

/**
 * The verification id is part of the message, so the same code under two
 * different challenges produces two different hashes. A leaked Redis dump
 * therefore cannot be turned into a usable code without the HMAC secret.
 */
export function hashOtpCode(secret: string, verificationId: string, code: string): string {
  return createHmac('sha256', secret).update(`${verificationId}:${code}`, 'utf8').digest('hex');
}

/** Used in unit tests and for any comparison performed outside Redis. */
export function otpCodesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');

  if (a.length !== b.length) {
    return false;
  }

  return timingSafeEqual(a, b);
}
