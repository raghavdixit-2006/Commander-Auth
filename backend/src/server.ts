import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import Fastify from 'fastify';
import { createAccountsModule } from './modules/accounts/index.js';
import { createAuthModule } from './modules/auth/index.js';
import { createClientsModule } from './modules/clients/index.js';
import {
  createEmailProvider,
  createNotificationReadModel,
  renderOtpEmail,
} from './modules/notification/index.js';
import { createOtpModule } from './modules/otp/index.js';
import { createProjectsModule } from './modules/projects/index.js';
import { createUsageModule } from './modules/usage/index.js';
import { loadConfig, toTrustProxy } from './platform/config.js';
import { parseAllowedOrigins, registerCors } from './platform/cors.js';
import { createDatabase } from './platform/db.js';
import { registerErrorHandlers } from './platform/errors.js';
import { registerHealthRoutes } from './platform/health.js';
import { createLogger } from './platform/logger.js';
import {
  createHttpMetrics,
  registerHttpMetrics,
  registerMetricsRoute,
} from './platform/metrics.js';
import { registerOpenApi } from './platform/openapi.js';
import { createRedis } from './platform/redis.js';
import { registerSecurityHeaders } from './platform/security.js';

// Local development convenience. Production supplies real environment
// variables; missing config still fails loudly in loadConfig().
if (existsSync('.env')) {
  loadEnvFile('.env');
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const metrics = config.METRICS_ENABLED ? createHttpMetrics() : null;
  const database = createDatabase(config, logger);
  const redis = createRedis(config, logger);
  const clients = createClientsModule(database.db);
  const projects = createProjectsModule(database.db);
  const usage = createUsageModule({ db: database.db });
  // Read-only notification history for console/API reads, plus a stateless
  // transactional email sender for first-time account sign-up OTPs.
  const notifications = createNotificationReadModel(database.db);
  const signupEmailProvider = createEmailProvider({
    provider: config.EMAIL_PROVIDER,
    fromEmail: config.EMAIL_FROM,
    fromName: config.EMAIL_FROM_NAME,
    mailpitApiUrl: config.MAILPIT_API_URL,
    ...(config.RESEND_API_KEY !== undefined ? { resendApiKey: config.RESEND_API_KEY } : {}),
    ...(config.BREVO_API_KEY !== undefined ? { brevoApiKey: config.BREVO_API_KEY } : {}),
  });

  const accounts = createAccountsModule({
    db: database.db,
    redis,
    sessionTtlDays: config.SESSION_TTL_DAYS,
    cookieSecure: config.SESSION_COOKIE_SECURE ?? config.NODE_ENV === 'production',
    signupEnabled: config.CONSOLE_SIGNUP_ENABLED,
    organizations: {
      create: (input) => clients.service.createClient(input),
      findByEmail: (email) => clients.service.findClientByEmail(email),
      listByIds: (ids) => clients.service.findClientsByIds(ids),
    },
    projects: {
      createDefault: (clientId) => projects.service.createDefault(clientId),
    },
    otp: {
      hmacSecret: config.OTP_HMAC_SECRET,
      ttlSeconds: config.OTP_TTL_SECONDS,
      maxAttempts: config.OTP_MAX_ATTEMPTS,
      resendCooldownSeconds: config.OTP_RESEND_COOLDOWN_SECONDS,
      maxResends: config.OTP_MAX_RESENDS,
      sendVerificationEmail: async ({ email, code, expiresAt }) => {
        const rendered = renderOtpEmail({
          code,
          expiresAt,
          brand: { name: config.EMAIL_FROM_NAME },
        });
        await signupEmailProvider.send({ to: email, ...rendered });
      },
    },
    oauth: {
      stateSecret: config.OTP_HMAC_SECRET,
      ...(config.CONSOLE_PUBLIC_URL !== undefined ? { publicUrl: config.CONSOLE_PUBLIC_URL } : {}),
      trustedOrigins: config.TRUSTED_ORIGINS,
      ...(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: config.GOOGLE_CLIENT_ID,
              clientSecret: config.GOOGLE_CLIENT_SECRET,
            },
          }
        : {}),
      ...(config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: config.GITHUB_CLIENT_ID,
              clientSecret: config.GITHUB_CLIENT_SECRET,
            },
          }
        : {}),
    },
    trustedOrigins: config.TRUSTED_ORIGINS,
    onError: (error, context) =>
      logger.error({ err: error, context }, 'accounts side effect failed'),
  });

  const otp = createOtpModule({
    db: database.db,
    redis,
    hmacSecret: config.OTP_HMAC_SECRET,
    hmacSecretVersion: config.OTP_HMAC_SECRET_VERSION,
    encryptionKey: config.OTP_ENCRYPTION_KEY,
    limits: {
      ttlSeconds: config.OTP_TTL_SECONDS,
      maxAttempts: config.OTP_MAX_ATTEMPTS,
      resendCooldownSeconds: config.OTP_RESEND_COOLDOWN_SECONDS,
      maxResends: config.OTP_MAX_RESENDS,
      clientPerMinute: config.OTP_RATE_LIMIT_CLIENT_PER_MINUTE,
      emailPerHour: config.OTP_RATE_LIMIT_EMAIL_PER_HOUR,
      ipPerMinute: config.OTP_RATE_LIMIT_IP_PER_MINUTE,
      idempotencyTtlSeconds: config.IDEMPOTENCY_TTL_SECONDS,
    },
    recordUsage: (event) => usage.service.record(event),
    onError: (error, context) => logger.error({ err: error, context }, 'otp side effect failed'),
  });

  const auth = createAuthModule({
    db: database.db,
    pepper: config.API_KEY_PEPPER,
    pepperVersion: config.API_KEY_PEPPER_VERSION,
    // Auth asks the clients module for the tenant's status rather than
    // reading its schema. One indexed lookup, then the guard decides.
    getClientStatus: async (clientId) =>
      (await clients.service.findClientById(clientId))?.status ?? null,
    session: {
      resolveSession: accounts.resolveSession,
      readSessionToken: accounts.readSessionToken,
    },
    projectExists: (clientId, projectId) => projects.service.exists(clientId, projectId),
    trustedOrigins: config.TRUSTED_ORIGINS,
    onError: (error, context) => logger.error({ err: error, context }, 'auth side effect failed'),
  });

  const app = Fastify({
    loggerInstance: logger,
    genReqId: () => randomUUID(),
    trustProxy: toTrustProxy(config.TRUST_PROXY),
    bodyLimit: config.BODY_LIMIT_BYTES,
    requestTimeout: config.REQUEST_TIMEOUT_MS,
    // Fastify strips unknown body fields by default, which would turn a typo
    // in a PATCH into a silent no-op. Reject instead when a schema forbids them.
    ajv: { customOptions: { removeAdditional: false } },
  });

  // Must run before routes so a preflight is answered before auth runs.
  await registerCors(app, parseAllowedOrigins(config.CORS_ALLOWED_ORIGINS));

  // Must run before routes so the generator captures their schemas.
  await registerOpenApi(app, { enabled: config.OPENAPI_ENABLED, version: '0.1.0' });

  registerErrorHandlers(app, metrics ?? undefined);
  registerSecurityHeaders(app);

  if (metrics) {
    registerHttpMetrics(app, metrics);
  }

  registerHealthRoutes(app, {
    checkPostgres: () => database.pool.query('select 1'),
    checkRedis: () => redis.ping(),
  });
  clients.registerRoutes(app, { authenticate: auth.authenticate });
  projects.registerRoutes(app, { authenticate: auth.authenticate });
  otp.registerRoutes(app, { authenticate: auth.authenticate });
  usage.registerRoutes(app, { authenticate: auth.authenticate });
  accounts.registerRoutes(app);
  auth.registerRoutes(app, { authenticate: auth.authenticate });
  notifications.registerRoutes(app, { authenticate: auth.authenticate });

  if (metrics) {
    registerMetricsRoute(app, {
      registry: metrics.registry,
      ...(config.METRICS_TOKEN !== undefined ? { token: config.METRICS_TOKEN } : {}),
    });
  }

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');

    try {
      await app.close();
      await database.pool.end();
      redis.disconnect();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'error during shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    logger.error({ err: error }, 'failed to start');
    await database.pool.end();
    redis.disconnect();
    process.exit(1);
  }
}

await main();
