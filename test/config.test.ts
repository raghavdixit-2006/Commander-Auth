import { describe, expect, it } from 'vitest';
import { ConfigError, loadServerConfig } from '../server/config.js';

describe('loadServerConfig', () => {
  it('applies development defaults', () => {
    expect(loadServerConfig({})).toEqual({
      BACKEND_URL: 'http://localhost:8080',
      HOST: '0.0.0.0',
      PORT: 8080,
      LOG_LEVEL: 'info',
    });
  });

  it('requires BACKEND_URL in production', () => {
    expect(() => loadServerConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
  });

  it('accepts an https origin and drops a trailing slash', () => {
    expect(
      loadServerConfig({
        NODE_ENV: 'production',
        BACKEND_URL: 'https://api.example.com/',
      }).BACKEND_URL,
    ).toBe('https://api.example.com');
  });

  it('rejects malformed or non-origin backend URLs', () => {
    for (const value of [
      'not a url',
      'ftp://api.example.com',
      'https://api.example.com/base',
      'https://api.example.com?x=1',
      'https://user:pass@api.example.com',
    ]) {
      expect(() => loadServerConfig({ BACKEND_URL: value })).toThrow(ConfigError);
    }
  });

  it('falls back to SERVER_PORT when PORT is unset', () => {
    expect(loadServerConfig({ SERVER_PORT: '9090' }).PORT).toBe(9090);
    expect(loadServerConfig({ PORT: '8081', SERVER_PORT: '9090' }).PORT).toBe(8081);
  });

  it('rejects invalid ports and log levels', () => {
    for (const value of ['0', '65536', 'abc', '1.5', '-1']) {
      expect(() => loadServerConfig({ PORT: value })).toThrow(ConfigError);
    }

    expect(() => loadServerConfig({ LOG_LEVEL: 'verbose' })).toThrow(ConfigError);
  });
});
