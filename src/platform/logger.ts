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
  return pino({
    level: config.LOG_LEVEL,
    base: { service: 'otpaas' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  });
}
