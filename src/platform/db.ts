import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Logger } from 'pino';
import type { AppConfig } from './config.js';

export function createDatabase(config: AppConfig, logger: Logger) {
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: config.DATABASE_CONNECT_TIMEOUT_MS,
    application_name: 'otpaas',
  });

  // An unhandled 'error' event on an idle client would crash the process.
  pool.on('error', (error) => {
    logger.error({ err: error }, 'postgres pool error');
  });

  const db = drizzle({ client: pool });

  return { pool, db };
}

export type Database = ReturnType<typeof createDatabase>;
