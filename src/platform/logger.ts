import { type Logger, pino } from 'pino';
import type { AppConfig } from './config.js';

/**
 * Anything that must never reach a log line. Secrets and PII only — this list
 * is intentionally narrow so normal debugging output stays useful.
 */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.email',
  '*.recipientEmail',
  '*.recipient_email',
  '*.otp',
  '*.payload',
];

export function createLogger(config: AppConfig): Logger {
  // Local terminals get coloured one-line logs. Production always emits JSON
  // so a log collector can parse it, and so the dev-only pino-pretty package
  // is never loaded from the slim runtime image.
  const pretty = config.NODE_ENV !== 'production' && (config.LOG_PRETTY ?? true);

  return pino({
    level: config.LOG_LEVEL,
    base: { service: 'otpaas' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:HH:MM:ss.l',
              ignore: 'pid,hostname,service',
              singleLine: true,
            },
          },
        }
      : {}),
  });
}
