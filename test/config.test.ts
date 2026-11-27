import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/platform/config.js';

const validEnv = {
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  API_KEY_PEPPER: 'test-pepper-with-at-least-32-characters',
  OTP_HMAC_SECRET: 'test-otp-hmac-secret-at-least-32-chars',
  OTP_ENCRYPTION_KEY: 'a'.repeat(64),
};

describe('loadConfig', () => {
  it('applies defaults for optional values', () => {
    const config = loadConfig(validEnv);

    expect(config.NODE_ENV).toBe('development');
    expect(config.HOST).toBe('0.0.0.0');
    expect(config.PORT).toBe(8080);
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('coerces PORT from a string', () => {
    expect(loadConfig({ ...validEnv, PORT: '9090' }).PORT).toBe(9090);
  });

  it('throws when a required value is missing', () => {
    expect(() => loadConfig({ REDIS_URL: validEnv.REDIS_URL })).toThrow(ConfigError);
  });

  it('rejects a malformed database URL', () => {
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: 'not-a-url' })).toThrow(ConfigError);
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadConfig({ ...validEnv, PORT: '70000' })).toThrow(ConfigError);
  });

  it('rejects a short API key pepper', () => {
    expect(() => loadConfig({ ...validEnv, API_KEY_PEPPER: 'too-short' })).toThrow(ConfigError);
  });

  it('rejects a short OTP HMAC secret', () => {
    expect(() => loadConfig({ ...validEnv, OTP_HMAC_SECRET: 'too-short' })).toThrow(ConfigError);
  });

  it('rejects a malformed OTP encryption key', () => {
    expect(() => loadConfig({ ...validEnv, OTP_ENCRYPTION_KEY: 'not-hex' })).toThrow(ConfigError);
  });

  it('defaults to the local Mailpit provider', () => {
    const config = loadConfig(validEnv);

    expect(config.EMAIL_PROVIDER).toBe('mailpit');
    expect(config.MAILPIT_API_URL).toBe('http://127.0.0.1:8025');
    expect(config.WORKER_POLL_INTERVAL_MS).toBe(2_000);
  });

  it('requires a Resend API key when Resend is selected', () => {
    expect(() => loadConfig({ ...validEnv, EMAIL_PROVIDER: 'resend' })).toThrow(ConfigError);
    expect(
      loadConfig({ ...validEnv, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test' })
        .EMAIL_PROVIDER,
    ).toBe('resend');
  });

  it('rejects an unknown email provider', () => {
    expect(() => loadConfig({ ...validEnv, EMAIL_PROVIDER: 'smtp' })).toThrow(ConfigError);
  });

  it('reports which variable failed', () => {
    try {
      loadConfig({ REDIS_URL: validEnv.REDIS_URL });
      expect.unreachable('loadConfig should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).issues.join('\n')).toContain('DATABASE_URL');
    }
  });
});
