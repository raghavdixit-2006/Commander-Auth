export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface ServerConfig {
  BACKEND_URL: string;
  HOST: string;
  PORT: number;
  LOG_LEVEL: LogLevel;
}

const LOG_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

export class ConfigError extends Error {}

/**
 * The proxy uses one upstream origin, so a path, query, or embedded credential
 * would produce surprising destinations. Validate once at startup and fail
 * with a message that names the variable rather than at the first request.
 */
function parseBackendUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError('BACKEND_URL must be a valid absolute URL.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError('BACKEND_URL must use http or https.');
  }

  if (
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new ConfigError('BACKEND_URL must be an origin with no path, query, or credentials.');
  }

  return url.origin;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const rawBackend = env.BACKEND_URL?.trim() ?? '';

  if (rawBackend === '' && nodeEnv === 'production') {
    throw new ConfigError('BACKEND_URL is required in production.');
  }

  const rawPort = env.PORT?.trim() || env.SERVER_PORT?.trim() || '8080';

  if (!/^\d{1,5}$/.test(rawPort)) {
    throw new ConfigError('PORT and SERVER_PORT must be an integer between 1 and 65535.');
  }

  const port = Number(rawPort);

  if (port < 1 || port > 65535) {
    throw new ConfigError('PORT and SERVER_PORT must be an integer between 1 and 65535.');
  }

  const rawLevel = env.LOG_LEVEL?.trim() || 'info';

  if (!LOG_LEVELS.includes(rawLevel as LogLevel)) {
    throw new ConfigError(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}.`);
  }

  return Object.freeze({
    BACKEND_URL: parseBackendUrl(rawBackend === '' ? 'http://localhost:8080' : rawBackend),
    HOST: env.HOST?.trim() || '0.0.0.0',
    PORT: port,
    LOG_LEVEL: rawLevel as LogLevel,
  });
}
