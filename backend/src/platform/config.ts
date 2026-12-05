import { isIP } from 'node:net';
import { z } from 'zod';

/**
 * `.env` files commonly leave optional secrets as `KEY=`. Treat that as
 * "not set" instead of an empty string, so copying `.env.example` does not
 * fail validation when the provider does not need the secret.
 */
const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().min(1).optional(),
);

/**
 * Parses one exact browser origin. A configured value must be an http(s) URL
 * whose serialized origin is the whole value: paths, queries, fragments,
 * credentials, and wildcard hosts are all rejected. A trailing slash is
 * accepted because `URL.origin` strips it.
 */
function exactHttpOrigin(value: string): string | null {
  if (value.length === 0 || value.includes('*')) {
    return null;
  }

  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  if (url.username !== '' || url.password !== '') {
    return null;
  }

  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    return null;
  }

  return url.origin;
}

/** Accepts a bare IP or an IP/CIDR pair, with a prefix in range. */
function isIpOrCidr(value: string): boolean {
  const slash = value.indexOf('/');

  if (slash === -1) {
    return isIP(value) !== 0;
  }

  const address = value.slice(0, slash);
  const prefixText = value.slice(slash + 1);
  const family = isIP(address);

  if (family === 0 || !/^\d{1,3}$/.test(prefixText)) {
    return false;
  }

  const prefix = Number(prefixText);

  return family === 4 ? prefix <= 32 : prefix <= 128;
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().max(65535).default(8080),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    // Human-readable logs for local work. Always off in production, where the
    // output must stay machine-parseable JSON on stdout.
    LOG_PRETTY: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    DATABASE_URL: z.url(),
    // Per-process pool size. Keep API + worker below the database plan's
    // connection limit, especially behind a shared pooler.
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(5_000),
    REDIS_URL: z.url(),

    // HTTP hardening. The body limit caps JSON payloads (metadata is the only
    // user-controlled bulk); the request timeout bounds slow-loris style
    // requests that never finish sending headers plus body.
    BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(65_536),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(0).max(300_000).default(30_000),
    // OpenAPI spec (`/docs/json`) and Swagger UI (`/docs`). Disable in
    // production if the documentation should not be public.
    OPENAPI_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    // Browser origins allowed to call the API cross-origin, comma separated.
    // Supports an exact origin (https://app.example.com) or a subdomain
    // wildcard (https://*.example.com). Empty keeps the API same-origin only.
    CORS_ALLOWED_ORIGINS: optionalString,
    // Exact browser origins allowed to send cookie-authenticated writes when
    // a frontend proxy fronts the API. Deliberately stricter than CORS: a
    // wildcard would make the CSRF check meaningless. Empty keeps same-host
    // Origin checks only.
    TRUSTED_ORIGINS: z
      .string()
      .optional()
      .transform((value, ctx): string[] => {
        if (value === undefined || value.trim() === '') {
          return [];
        }

        const origins: string[] = [];

        for (const raw of value.split(',')) {
          const entry = raw.trim();
          const origin = exactHttpOrigin(entry);

          if (origin === null) {
            ctx.addIssue({
              code: 'custom',
              message: `TRUSTED_ORIGINS entry "${entry}" must be an exact http(s) origin with no path, query, credentials, or wildcard`,
            });
            continue;
          }

          if (!origins.includes(origin)) {
            origins.push(origin);
          }
        }

        return origins;
      }),
    // How many reverse proxies sit in front of the API. Unset or `false`
    // trusts nothing; a positive integer counts hops; a comma-separated list
    // names proxy IPs/CIDRs. `true` is rejected on purpose: trusting every
    // upstream lets a client spoof X-Forwarded-For and dodge IP rate limits.
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((value, ctx): false | number | string[] => {
        if (value === undefined || value.trim() === '') {
          return false;
        }

        const raw = value.trim();

        if (raw.toLowerCase() === 'false') {
          return false;
        }

        if (/^[1-9]\d*$/.test(raw)) {
          return Number(raw);
        }

        if (raw.toLowerCase() === 'true') {
          ctx.addIssue({
            code: 'custom',
            message:
              'TRUST_PROXY must be false, a positive hop count, or a comma-separated list of IPs/CIDRs',
          });
          return false;
        }

        const proxies = raw.split(',').map((entry) => entry.trim());

        if (proxies.every(isIpOrCidr)) {
          return proxies;
        }

        ctx.addIssue({
          code: 'custom',
          message:
            'TRUST_PROXY must be false, a positive hop count, or a comma-separated list of IPs/CIDRs',
        });
        return false;
      }),

    // Console accounts. A session is an httpOnly cookie; its TTL is absolute.
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    // Set to false only when serving over plain HTTP, for example localhost.
    // Defaults to true in production and false everywhere else.
    SESSION_COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    // Public self-serve sign-up. Disable on a private deployment.
    CONSOLE_SIGNUP_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    // Canonical public console origin used when building OAuth redirect URIs
    // behind proxies. Falls back to the matching TRUSTED_ORIGINS entry or host.
    CONSOLE_PUBLIC_URL: z
      .preprocess(
        (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
        z.string().optional(),
      )
      .transform((value, ctx): string | undefined => {
        if (value === undefined) {
          return undefined;
        }

        const origin = exactHttpOrigin(value.trim());

        if (origin === null) {
          ctx.addIssue({
            code: 'custom',
            message:
              'CONSOLE_PUBLIC_URL must be an exact http(s) origin with no path, query, credentials, or wildcard',
          });
          return undefined;
        }

        return origin;
      }),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GITHUB_CLIENT_ID: optionalString,
    GITHUB_CLIENT_SECRET: optionalString,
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
    // How long a generate/resend `Idempotency-Key` replay stays valid.
    IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().min(60).max(604_800).default(86_400),

    // Delivery. Mailpit is the local default; Resend or Brevo in production.
    EMAIL_PROVIDER: z.enum(['mailpit', 'resend', 'brevo']).default('mailpit'),
    EMAIL_FROM: z.email().default('no-reply@commander-auth.local'),
    EMAIL_FROM_NAME: z.string().min(1).default('Commander Auth'),
    MAILPIT_API_URL: z.url().default('http://127.0.0.1:8025'),
    RESEND_API_KEY: optionalString,
    BREVO_API_KEY: optionalString,
    EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    EMAIL_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(600).default(5),
    EMAIL_RETRY_MAX_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),

    // Worker loop and outbox claiming. Two leases: one for the outbox handoff,
    // one for a provider send already in flight.
    WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(2_000),
    WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(20),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(10),
    OUTBOX_LEASE_SECONDS: z.coerce.number().int().min(10).max(3600).default(60),
    EMAIL_LEASE_SECONDS: z.coerce.number().int().min(10).max(3600).default(60),

    // Worker liveness. The heartbeat is refreshed every interval with a TTL of
    // three intervals; the ops check treats anything older as a dead worker.
    WORKER_HEARTBEAT_SECONDS: z.coerce.number().int().min(2).max(300).default(10),
    OPS_HEARTBEAT_STALE_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
    OPS_BACKLOG_WARN_SECONDS: z.coerce.number().int().min(30).max(86_400).default(300),

    // Prometheus metrics. The API serves /metrics on its main port; the worker
    // serves the same registry on WORKER_METRICS_PORT. Set METRICS_TOKEN to
    // require `Authorization: Bearer <token>`; otherwise restrict access at
    // the network layer in production.
    METRICS_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    METRICS_TOKEN: optionalString,
    WORKER_METRICS_PORT: z.coerce.number().int().positive().max(65535).default(9464),

    // Retention. The worker runs a pass on an interval by default, so old
    // rows are deleted without an external scheduler. Set RETENTION_ENABLED
    // to false when cron or a platform job runs `node dist/retention.js`.
    RETENTION_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    RETENTION_INTERVAL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
    // Give migrations time to finish before the first pass.
    RETENTION_INITIAL_DELAY_SECONDS: z.coerce.number().int().min(0).max(86_400).default(300),
    RETENTION_USAGE_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
    RETENTION_DELIVERIES_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    RETENTION_VERIFICATIONS_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    RETENTION_BATCH_SIZE: z.coerce.number().int().min(1).max(100_000).default(1_000),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'RESEND_API_KEY is required when EMAIL_PROVIDER=resend',
      });
    }

    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
        message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be configured together',
      });
    }

    if (Boolean(env.GITHUB_CLIENT_ID) !== Boolean(env.GITHUB_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [env.GITHUB_CLIENT_ID ? 'GITHUB_CLIENT_SECRET' : 'GITHUB_CLIENT_ID'],
        message: 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be configured together',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

/**
 * Maps the parsed `TRUST_PROXY` setting to the shape Fastify expects.
 *
 * This Fastify version treats a numeric trust value as "trust nothing", so a
 * hop count becomes the equivalent predicate: the socket peer is hop 0, and
 * the first `hops` addresses in the chain are trusted. That keeps a direct
 * client from claiming extra hops.
 */
export function toTrustProxy(
  setting: AppConfig['TRUST_PROXY'],
): false | string[] | ((address: string, hop: number) => boolean) {
  if (typeof setting !== 'number') {
    return setting;
  }

  return (_address, hop) => hop < setting;
}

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
  // Some hosts (Botkeep, for example) inject the assigned HTTP port as
  // SERVER_PORT instead of PORT. Treat it as PORT when PORT is not set.
  const normalizedEnv =
    (env.PORT === undefined || env.PORT.trim() === '') &&
    env.SERVER_PORT !== undefined &&
    env.SERVER_PORT.trim() !== ''
      ? { ...env, PORT: env.SERVER_PORT }
      : env;

  const result = envSchema.safeParse(normalizedEnv);

  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigError(issues);
  }

  return result.data;
}
