import { describe, expect, it } from 'vitest';
import {
  generateOtpCode,
  hashOtpCode,
  OTP_CODE_LENGTH,
  otpCodesMatch,
} from '../../src/modules/otp/internal/code.js';

const SECRET = 'test-otp-hmac-secret-at-least-32-chars';

describe('otp codes', () => {
  it('generates a six digit code, keeping leading zeros', () => {
    for (let index = 0; index < 200; index += 1) {
      const code = generateOtpCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(code).toHaveLength(OTP_CODE_LENGTH);
    }
  });

  it('honours a custom length', () => {
    expect(generateOtpCode(8)).toMatch(/^\d{8}$/);
  });

  it('hashes the code together with the verification id', () => {
    const code = '123456';

    expect(hashOtpCode(SECRET, 'verification-a', code)).toBe(
      hashOtpCode(SECRET, 'verification-a', code),
    );
    expect(hashOtpCode(SECRET, 'verification-a', code)).not.toBe(
      hashOtpCode(SECRET, 'verification-b', code),
    );
    expect(hashOtpCode(SECRET, 'verification-a', code)).not.toBe(
      hashOtpCode(`${SECRET}-other`, 'verification-a', code),
    );
    expect(hashOtpCode(SECRET, 'verification-a', code)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('compares codes without throwing on length mismatch', () => {
    expect(otpCodesMatch('123456', '123456')).toBe(true);
    expect(otpCodesMatch('123456', '654321')).toBe(false);
    expect(otpCodesMatch('123456', '12345')).toBe(false);
  });
});
