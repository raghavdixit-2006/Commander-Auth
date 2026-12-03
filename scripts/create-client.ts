import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { createClientsModule } from '../src/modules/clients/index.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { AppError } from '../src/platform/errors.js';
import { createLogger } from '../src/platform/logger.js';

if (existsSync('.env')) {
  loadEnvFile('.env');
}

const usage = `
Usage: pnpm create-client -- --email <address> --company <name> [options]

Required:
  --email <address>        Login email for the tenant.
  --company <name>         Company name shown to the tenant.

Options:
  --display-name <text>    Name used in OTP emails (default: company name).
  --brand-color <hex>      Email accent colour, for example #2563EB.
  --help, -h               Show this message.

Create a key for the new tenant next:
  pnpm create-api-key -- --email <address> --label "console"
`;

function fail(message: string): never {
  console.error(`error: ${message}\n${usage}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    company: { type: 'string' },
    'display-name': { type: 'string' },
    'brand-color': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(usage);
  process.exit(0);
}

const email = values.email?.trim();
const companyName = values.company?.trim();

if (!email) {
  fail('--email is required');
}

if (!companyName) {
  fail('--company is required');
}

const displayName = values['display-name']?.trim() || undefined;
const brandColor = values['brand-color']?.trim() || undefined;

const config = loadConfig();
const logger = createLogger(config);
const database = createDatabase(config, logger);
const clients = createClientsModule(database.db);

try {
  const existing = await clients.service.findClientByEmail(email);

  if (existing) {
    console.log('');
    console.log(`Client already exists: ${existing.companyName} <${existing.email}>`);
    console.log(`  id: ${existing.id}`);
    console.log('');
  } else {
    const created = await clients.service.createClient({
      companyName,
      email,
      ...(displayName !== undefined ? { displayName } : {}),
      ...(brandColor !== undefined ? { brandColor } : {}),
    });

    console.log('');
    console.log(`Client created: ${created.companyName} <${created.email}>`);
    console.log(`  id: ${created.id}`);
    console.log('');
    console.log('Create an API key for this client:');
    console.log(`  pnpm create-api-key -- --email ${created.email} --label "console"`);
    console.log('');
  }
} catch (error) {
  if (error instanceof AppError) {
    console.error(`error: ${error.message}`);

    for (const issue of error.errors ?? []) {
      console.error(`  ${issue.path}: ${issue.message}`);
    }
  } else {
    console.error(error);
  }

  process.exitCode = 1;
} finally {
  await database.pool.end();
}
