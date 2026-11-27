import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createClientsModule } from '../src/modules/clients/index.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { createLogger } from '../src/platform/logger.js';

if (existsSync('.env')) {
  loadEnvFile('.env');
}

const SEED_CLIENT = {
  companyName: 'Acme Corporation',
  email: 'admin@acme.test',
  displayName: 'Acme',
  brandColor: '#2563EB',
};

const config = loadConfig();
const logger = createLogger(config);
const database = createDatabase(config, logger);
const clients = createClientsModule(database.db);

try {
  const existing = await clients.service.findClientByEmail(SEED_CLIENT.email);

  if (existing) {
    logger.info({ clientId: existing.id, email: existing.email }, 'seed client already exists');
  } else {
    const created = await clients.service.createClient(SEED_CLIENT);
    logger.info({ clientId: created.id, email: created.email }, 'seed client created');
  }
} finally {
  await database.pool.end();
}
