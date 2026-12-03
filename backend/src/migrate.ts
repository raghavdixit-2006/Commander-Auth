import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

// Local convenience only. Containers receive DATABASE_URL from the
// orchestrator and have no .env inside the image.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

const url = process.env.DATABASE_URL;

if (!url) {
  console.error('DATABASE_URL is required to apply migrations');
  process.exit(1);
}

/**
 * Compiled migration entry point for production images.
 *
 * Drizzle's runtime migrator (`drizzle-orm/node-postgres/migrator`) is a
 * production dependency, so the runtime image does not need drizzle-kit or any
 * dev dependencies. Migrations are idempotent: the journal tracks applied
 * entries, so running this before every deploy is safe.
 */
const pool = new Pool({
  connectionString: url,
  max: 1,
  connectionTimeoutMillis: 10_000,
});

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder: 'drizzle' });
  console.log('migrations applied');
} catch (error) {
  console.error('migration failed', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
