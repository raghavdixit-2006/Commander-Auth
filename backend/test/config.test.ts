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

  it('applies ops and retention defaults', () => {
    const config = loadConfig(validEnv);

    expect(config.WORKER_HEARTBEAT_SECONDS).toBe(10);
    expect(config.OPS_HEARTBEAT_STALE_SECONDS).toBe(60);
    expect(config.OPS_BACKLOG_WARN_SECONDS).toBe(300);
    expect(config.RETENTION_USAGE_DAYS).toBe(90);
    expect(config.RETENTION_DELIVERIES_DAYS).toBe(30);
    expect(config.RETENTION_VERIFICATIONS_DAYS).toBe(30);
    expect(config.RETENTION_BATCH_SIZE).toBe(1_000);
    expect(config.RETENTION_ENABLED).toBe(true);
    expect(config.RETENTION_INTERVAL_HOURS).toBe(24);
    expect(config.RETENTION_INITIAL_DELAY_SECONDS).toBe(300);
  });

  it('treats an empty optional Resend key as unset for Mailpit', () => {
    const config = loadConfig({ ...validEnv, RESEND_API_KEY: '' });

    expect(config.EMAIL_PROVIDER).toBe('mailpit');
    expect(config.RESEND_API_KEY).toBeUndefined();
  });

  it('defaults metrics on and applies the worker metrics port', () => {
    const config = loadConfig(validEnv);

    expect(config.METRICS_ENABLED).toBe(true);
    expect(config.METRICS_TOKEN).toBeUndefined();
    expect(config.WORKER_METRICS_PORT).toBe(9464);
  });

  it('parses metrics switches and treats a blank token as unset', () => {
    expect(loadConfig({ ...validEnv, METRICS_ENABLED: 'false' }).METRICS_ENABLED).toBe(false);
    expect(loadConfig({ ...validEnv, METRICS_TOKEN: '' }).METRICS_TOKEN).toBeUndefined();
    expect(loadConfig({ ...validEnv, METRICS_TOKEN: 'secret' }).METRICS_TOKEN).toBe('secret');
  });

  it('parses LOG_PRETTY as an optional switch', () => {
    expect(loadConfig(validEnv).LOG_PRETTY).toBeUndefined();
    expect(loadConfig({ ...validEnv, LOG_PRETTY: 'true' }).LOG_PRETTY).toBe(true);
    expect(loadConfig({ ...validEnv, LOG_PRETTY: 'false' }).LOG_PRETTY).toBe(false);
  });

  it('falls back to SERVER_PORT when PORT is not set', () => {
    expect(loadConfig(validEnv).PORT).toBe(8080);
    expect(loadConfig({ ...validEnv, SERVER_PORT: '9090' }).PORT).toBe(9090);
    expect(loadConfig({ ...validEnv, PORT: '', SERVER_PORT: '9090' }).PORT).toBe(9090);
    expect(loadConfig({ ...validEnv, PORT: '8081', SERVER_PORT: '9090' }).PORT).toBe(8081);
  });

  it('keeps the CORS allowlist as a string and treats blank as unset', () => {
    expect(loadConfig(validEnv).CORS_ALLOWED_ORIGINS).toBeUndefined();
    expect(
      loadConfig({ ...validEnv, CORS_ALLOWED_ORIGINS: '' }).CORS_ALLOWED_ORIGINS,
    ).toBeUndefined();
    expect(
      loadConfig({
        ...validEnv,
        CORS_ALLOWED_ORIGINS: 'https://app.example.com, https://*.example.com',
      }).CORS_ALLOWED_ORIGINS,
    ).toBe('https://app.example.com, https://*.example.com');
  });

  it('parses exact TRUSTED_ORIGINS and normalizes a trailing slash', () => {
    expect(loadConfig(validEnv).TRUSTED_ORIGINS).toEqual([]);
    expect(
      loadConfig({
        ...validEnv,
        TRUSTED_ORIGINS: 'https://app.example.com, http://localhost:5173',
      }).TRUSTED_ORIGINS,
    ).toEqual(['https://app.example.com', 'http://localhost:5173']);
    expect(
      loadConfig({ ...validEnv, TRUSTED_ORIGINS: 'https://app.example.com/' }).TRUSTED_ORIGINS,
    ).toEqual(['https://app.example.com']);
  });

  it('rejects wildcard, path, and malformed TRUSTED_ORIGINS values', () => {
    for (const value of [
      'https://*.example.com',
      'https://app.example.com/login',
      'https://app.example.com?next=1',
      'https://user:pass@app.example.com',
      'ftp://app.example.com',
      'app.example.com',
      ' https://app.example.com, ',
    ]) {
      expect(() => loadConfig({ ...validEnv, TRUSTED_ORIGINS: value })).toThrow(ConfigError);
    }
  });

  it('parses TRUST_PROXY as false, a hop count, or an IP/CIDR list', () => {
    expect(loadConfig(validEnv).TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '' }).TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(
      loadConfig({ ...validEnv, TRUST_PROXY: '127.0.0.1, 10.0.0.0/8, ::1' }).TRUST_PROXY,
    ).toEqual(['127.0.0.1', '10.0.0.0/8', '::1']);
  });

  it('rejects TRUST_PROXY=true and malformed values', () => {
    for (const value of [
      'true',
      'TRUE',
      'yes',
      '0',
      '-1',
      '1.5',
      'loopback',
      '10.0.0.1/33',
      '::1/129',
      '10.0.0.1,',
    ]) {
      expect(() => loadConfig({ ...validEnv, TRUST_PROXY: value })).toThrow(ConfigError);
    }
  });

  it('requires a Resend API key when Resend is selected', () => {
    expect(() => loadConfig({ ...validEnv, EMAIL_PROVIDER: 'resend' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...validEnv, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: '' })).toThrow(
      ConfigError,
    );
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

  it('requires paired OAuth client credentials when set', () => {
    expect(() => loadConfig({ ...validEnv, GOOGLE_CLIENT_ID: 'gid' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...validEnv, GOOGLE_CLIENT_SECRET: 'gsec' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...validEnv, GITHUB_CLIENT_ID: 'ghid' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...validEnv, GITHUB_CLIENT_SECRET: 'ghsec' })).toThrow(ConfigError);

    const parsed = loadConfig({
      ...validEnv,
      CONSOLE_PUBLIC_URL: 'https://console.example.com/',
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_CLIENT_SECRET: 'gsec',
      GITHUB_CLIENT_ID: 'ghid',
      GITHUB_CLIENT_SECRET: 'ghsec',
    });

    expect(parsed.CONSOLE_PUBLIC_URL).toBe('https://console.example.com');
    expect(parsed.GOOGLE_CLIENT_ID).toBe('gid');
    expect(parsed.GITHUB_CLIENT_ID).toBe('ghid');
  });

  it('rejects invalid CONSOLE_PUBLIC_URL values', () => {
    expect(() =>
      loadConfig({ ...validEnv, CONSOLE_PUBLIC_URL: 'https://console.example.com/path' }),
    ).toThrow(ConfigError);
  });
});
