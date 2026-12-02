import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  EmailMessage,
  EmailProvider,
  SendResult,
} from '../../src/modules/notification/internal/providers.js';
import { DrizzleNotificationRepository } from '../../src/modules/notification/internal/repository.js';
import {
  type DeliveryLimits,
  DeliveryWorker,
} from '../../src/modules/notification/internal/worker.js';
import type {
  ClaimedOutboxDelivery,
  DeliveryPayload,
  OutboxHandoff,
} from '../../src/platform/delivery.js';
import type { UsageEvent } from '../../src/platform/usage.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const VERIFICATION_ID = '00000000-0000-4000-8000-0000000000aa';

class NoopHandoff implements OutboxHandoff {
  decode(payloadEncrypted: string): DeliveryPayload {
    return JSON.parse(payloadEncrypted) as DeliveryPayload;
  }

  async claim(): Promise<ClaimedOutboxDelivery[]> {
    return [];
  }

  async complete(): Promise<boolean> {
    return true;
  }

  async retry(): Promise<void> {}

  async dead(): Promise<void> {}
}

class FlakyProvider implements EmailProvider {
  readonly name = 'fake';
  readonly sent: EmailMessage[] = [];
  failuresRemaining = 0;

  async send(message: EmailMessage): Promise<SendResult> {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      throw new Error('provider unavailable');
    }

    this.sent.push(message);
    return { id: `message-${this.sent.length}` };
  }
}

describe('DeliveryWorker (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let repository: DrizzleNotificationRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    pool = new Pool({ connectionString: container.getConnectionUri() });

    const migrationsDir = join(process.cwd(), 'drizzle');
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files) {
      await pool.query(await readFile(join(migrationsDir, file), 'utf8'));
    }

    repository = new DrizzleNotificationRepository(drizzle({ client: pool }));
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('truncate table notification.email_deliveries');
  });

  function build(overrides: Partial<DeliveryLimits> = {}) {
    const provider = new FlakyProvider();
    const usage: UsageEvent[] = [];
    const limits: DeliveryLimits = {
      batchSize: 10,
      maxAttempts: 3,
      retryBaseSeconds: 5,
      retryMaxSeconds: 60,
      leaseSeconds: 60,
      pollIntervalMs: 1000,
      ...overrides,
    };
    let current = NOW;

    const worker = new DeliveryWorker({
      handoff: new NoopHandoff(),
      repository,
      provider,
      limits,
      workerId: 'worker-integration',
      defaultBrandName: 'Commander Auth',
      recordUsage: async (event) => {
        usage.push(event);
      },
      now: () => current,
    });

    return {
      worker,
      provider,
      usage,
      advance(seconds: number) {
        current = new Date(current.getTime() + seconds * 1000);
      },
      now() {
        return current;
      },
    };
  }

  async function queueDelivery(maxAttempts: number) {
    const payload: DeliveryPayload = {
      verificationId: VERIFICATION_ID,
      clientId: CLIENT_ID,
      to: 'user@example.test',
      code: '123456',
      expiresAt: '2026-01-01T00:05:00.000Z',
    };

    return repository.upsertFromOutbox(
      {
        outboxId: randomUUID(),
        verificationId: VERIFICATION_ID,
        clientId: CLIENT_ID,
        provider: 'fake',
        payloadEncrypted: JSON.stringify(payload),
        maxAttempts,
      },
      NOW,
    );
  }

  it('persists exponential backoff across ticks and then sends', async () => {
    const { worker, provider, usage, advance } = build();
    const row = await queueDelivery(3);
    provider.failuresRemaining = 2;

    expect(await worker.tick()).toEqual({ handedOff: 0, sent: 0, failed: 1 });

    let stored = await repository.findById(row.id);
    expect(stored?.status).toBe('PENDING');
    expect(stored?.attempts).toBe(1);
    expect(stored?.lastError).toBe('provider unavailable');
    expect(stored?.nextAttemptAt.getTime()).toBe(NOW.getTime() + 5_000);

    // A second tick before the backoff elapses must not claim the row again.
    expect((await worker.tick()).failed).toBe(0);

    advance(5);

    expect((await worker.tick()).failed).toBe(1);

    stored = await repository.findById(row.id);
    expect(stored?.status).toBe('PENDING');
    expect(stored?.attempts).toBe(2);
    // Backoff doubles from the base: 5s -> 10s.
    expect(stored?.nextAttemptAt.getTime()).toBe(NOW.getTime() + 5_000 + 10_000);

    advance(10);

    expect(await worker.tick()).toEqual({ handedOff: 0, sent: 1, failed: 0 });

    stored = await repository.findById(row.id);
    expect(stored?.status).toBe('SENT');
    expect(stored?.attempts).toBe(3);
    expect(stored?.providerMessageId).toBe('message-1');
    expect(provider.sent).toHaveLength(1);
    expect(usage).toEqual([
      { clientId: CLIENT_ID, type: 'email.sent', verificationId: VERIFICATION_ID },
    ]);
  });

  it('stops retrying and marks the delivery DEAD at max attempts', async () => {
    const { worker, provider, usage, advance } = build({ maxAttempts: 2 });
    const row = await queueDelivery(2);
    provider.failuresRemaining = 99;

    expect((await worker.tick()).failed).toBe(1);

    advance(5);

    expect(await worker.tick()).toEqual({ handedOff: 0, sent: 0, failed: 1 });

    const stored = await repository.findById(row.id);
    expect(stored?.status).toBe('DEAD');
    expect(stored?.attempts).toBe(2);
    expect(stored?.lastError).toBe('provider unavailable');
    expect(usage).toEqual([
      { clientId: CLIENT_ID, type: 'email.failed', verificationId: VERIFICATION_ID },
    ]);

    // A DEAD row is terminal: later ticks never claim or send it again.
    advance(300);

    expect((await worker.tick()).failed).toBe(0);
    expect((await repository.findById(row.id))?.attempts).toBe(2);
    expect(provider.sent).toHaveLength(0);
  });

  it('reclaims a delivery after the lease of a crashed worker lapses', async () => {
    const { worker, advance } = build();
    const row = await queueDelivery(3);

    const orphaned = await repository.claimDue('crashed-worker', 10, NOW, 60);
    expect(orphaned).toHaveLength(1);
    expect(orphaned[0]?.id).toBe(row.id);

    // The lease is still live, so the healthy worker must not steal the row.
    expect((await worker.tick()).sent).toBe(0);

    advance(61);

    expect((await worker.tick()).sent).toBe(1);

    const stored = await repository.findById(row.id);
    expect(stored?.status).toBe('SENT');
    expect(stored?.attempts).toBe(2);
  });
});
