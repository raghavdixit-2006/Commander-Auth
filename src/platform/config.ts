import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  // HMAC pepper applied to API key secrets before storage. A leaked database
  // dump alone is then useless without this value. Rotating it invalidates
  // existing keys; bump API_KEY_PEPPER_VERSION at the same time.
  API_KEY_PEPPER: z.string().min(32, 'API_KEY_PEPPER must be at least 32 characters'),
  API_KEY_PEPPER_VERSION: z.coerce.number().int().positive().default(1),

  // OTP engine. The HMAC secret keeps the code out of Redis in plaintext; the
  // AES key encrypts the outbox payload (recipient + code) at rest.
  OTP_HMAC_SECRET: z.string().min(32, 'OTP_HMAC_SECRET must be at least 32 characters'),
  OTP_HMAC_SECRET_VERSION: z.coerce.number().int().positive().default(1),
  OTP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'OTP_ENCRYPTION_KEY must be 32 bytes as 64 hex characters'),
  OTP_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(600).default(30),
  OTP_MAX_RESENDS: z.coerce.number().int().min(0).max(10).default(3),
  OTP_RATE_LIMIT_CLIENT_PER_MINUTE: z.coerce.number().int().min(1).default(60),
  OTP_RATE_LIMIT_EMAIL_PER_HOUR: z.coerce.number().int().min(1).default(5),
  OTP_RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().min(1).default(30),
});

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n${issues.join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Parse and validate configuration from the environment.
 *
 * Deliberately takes the environment as an argument so it can be tested
 * without mutating `process.env`, and so boot fails loudly on bad input
 * instead of carrying `undefined` into the rest of the app.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);

  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigError(issues);
  }

  return result.data;
}
