import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { createConsoleUser, DuplicateConsoleUserError } from '../src/modules/accounts/index.js';
import { createClientsModule } from '../src/modules/clients/index.js';
import { createProjectsModule } from '../src/modules/projects/index.js';
import { isMembershipRole, type MembershipRole } from '../src/platform/auth-context.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { createLogger } from '../src/platform/logger.js';

if (existsSync('.env')) {
  loadEnvFile('.env');
}

const usage = `
Usage: pnpm create-user -- --email <address> --password <secret> [options]

Required:
  --email <address>        Sign-in email for the console account.
  --password <secret>      At least 10 characters. Stored as a scrypt hash.

Options:
  --name <text>            Display name. Defaults to the part before the @.
  --client <email|id>      Organization to join. Defaults to the client whose
                           contact email matches --email.
  --role <role>            OWNER, ADMIN, or MEMBER. Default: OWNER.
  --no-project             Do not create a starter project when the
                           organization has none.

Use this to give an existing tenant a console login. New self-serve accounts
are created at /signup instead.
`;

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    password: { type: 'string' },
    name: { type: 'string' },
    client: { type: 'string' },
    role: { type: 'string' },
    'no-project': { type: 'boolean' },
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

const password = values.password ?? '';

if (password.length < 10) {
  fail('--password must be at least 10 characters');
}

const role = (values.role ?? 'OWNER').toUpperCase();

if (!isMembershipRole(role)) {
  fail(`--role must be OWNER, ADMIN, or MEMBER, got "${values.role}"`);
}

const name = values.name?.trim() || email.split('@')[0] || email;

const config = loadConfig();
const logger = createLogger(config);
const database = createDatabase(config, logger);
const clients = createClientsModule(database.db);
const projects = createProjectsModule(database.db);

try {
  const client = values.client
    ? await findClient(values.client)
    : await clients.service.findClientByEmail(email);

  if (!client) {
    fail(
      `no organization found for ${values.client ?? email}. Pass --client with the organization's contact email or id.`,
    );
  }

  const user = await createConsoleUser(database.db, {
    email,
    password,
    name,
    clientId: client.id,
    role: role as MembershipRole,
  });

  if (!values['no-project']) {
    const existingProjects = await projects.service.list(client.id);

    if (existingProjects.length === 0) {
      await projects.service.createDefault(client.id);
    }
  }

  console.log('');
  console.log(`Console user created: ${user.email}`);
  console.log(`  id:           ${user.id}`);
  console.log(`  organization: ${client.companyName} (${client.id})`);
  console.log(`  role:         ${role}`);
  console.log('');
  console.log('  Sign in at /login, or at /dashboard/ if the console is served here.');
  console.log('');
} catch (error) {
  if (error instanceof DuplicateConsoleUserError) {
    fail(`a user with email ${email} already exists`);
  }

  throw error;
} finally {
  await database.pool.end();
}

async function findClient(reference: string) {
  const trimmed = reference.trim();

  if (trimmed.includes('@')) {
    return clients.service.findClientByEmail(trimmed);
  }

  return clients.service.findClientById(trimmed);
}
