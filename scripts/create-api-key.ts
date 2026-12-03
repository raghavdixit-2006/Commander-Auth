import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { type ApiKeyEnvironment, createAuthModule } from '../src/modules/auth/index.js';
import { createClientsModule } from '../src/modules/clients/index.js';
import { API_SCOPES, type ApiScope, isApiScope } from '../src/platform/auth-context.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { createLogger } from '../src/platform/logger.js';

if (existsSync('.env')) {
  loadEnvFile('.env');
}

const usage = `
Usage: pnpm create-api-key -- --email <address> [options]

Required:
  --email <address>        Email of the client that will own the key.

Options:
  --label <text>           Human note for the key, e.g. "production server".
  --scopes <list>          Comma-separated scopes (default: all).
                           One of: ${API_SCOPES.join(', ')}
  --expires <date>         ISO date after which the key stops working.
  --environment <env>      "live" or "test" (default: live).

The full key is printed once. It is not stored and cannot be recovered.
`;

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    label: { type: 'string' },
    scopes: { type: 'string' },
    expires: { type: 'string' },
    environment: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

function fail(message: string): never {
  console.error(`error: ${message}\n${usage}`);
  process.exit(1);
}

if (values.help) {
  console.log(usage);
  process.exit(0);
}

const email = values.email?.trim();

if (!email) {
  fail('--email is required');
}

const environment = values.environment ?? 'live';

if (environment !== 'live' && environment !== 'test') {
  fail(`--environment must be "live" or "test", got "${environment}"`);
}

let scopes: ApiScope[] | undefined;

if (values.scopes !== undefined) {
  const requested = values.scopes
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);

  const unknown = requested.filter((scope) => !isApiScope(scope));

  if (unknown.length > 0) {
    fail(`unknown scope(s): ${unknown.join(', ')}`);
  }

  scopes = [...new Set(requested as ApiScope[])];
}

let expiresAt: Date | null = null;

if (values.expires !== undefined) {
  const parsed = new Date(values.expires);

  if (Number.isNaN(parsed.getTime())) {
    fail(`--expires must be an ISO date, got "${values.expires}"`);
  }

  if (parsed.getTime() <= Date.now()) {
    fail('--expires must be in the future');
  }

  expiresAt = parsed;
}

const config = loadConfig();
const logger = createLogger(config);
const database = createDatabase(config, logger);
const clients = createClientsModule(database.db);
// The script only issues keys, so tenant-status lookup is not wired.
const auth = createAuthModule({
  db: database.db,
  pepper: config.API_KEY_PEPPER,
  pepperVersion: config.API_KEY_PEPPER_VERSION,
});

try {
  const client = await clients.service.findClientByEmail(email);

  if (!client) {
    fail(`no client found with email ${email}`);
  }

  const created = await auth.service.createApiKey({
    clientId: client.id,
    label: values.label ?? null,
    ...(scopes !== undefined ? { scopes } : {}),
    environment: environment as ApiKeyEnvironment,
    expiresAt,
  });

  console.log('');
  console.log(`API key created for ${client.companyName} (${client.id})`);
  console.log(`  id:          ${created.id}`);
  console.log(`  environment: ${created.environment}`);
  console.log(`  scopes:      ${created.scopes.join(', ')}`);
  console.log(`  expires:     ${created.expiresAt ?? 'never'}`);
  console.log('');
  console.log('  This key is shown once and cannot be recovered:');
  console.log('');
  console.log(`  ${created.key}`);
  console.log('');
} finally {
  await database.pool.end();
}
