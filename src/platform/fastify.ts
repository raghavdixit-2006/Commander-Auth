import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyTypeProviderDefault,
  RawServerDefault,
} from 'fastify';

/**
 * Fastify's `FastifyInstance` defaults to `FastifyBaseLogger`, but passing a
 * Pino instance to `loggerInstance` narrows the logger parameter to `Logger`.
 * Route-registration helpers stay generic over it so they accept both the
 * production instance and the bare instance used in tests.
 */
export type AppInstance<L extends FastifyBaseLogger = FastifyBaseLogger> = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  L,
  FastifyTypeProviderDefault
>;
