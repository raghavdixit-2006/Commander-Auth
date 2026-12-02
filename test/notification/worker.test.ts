import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type {
  EmailMessage,
  EmailProvider,
  SendResult,
} from '../../src/modules/notification/internal/providers.js';
import type {
  CreateDeliveryRecord,
  DeliveryListQuery,
  NotificationRepository,
} from '../../src/modules/notification/internal/repository.js';
import type { DeliveryRow } from '../../src/modules/notification/internal/schema.js';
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

const LIMITS: DeliveryLimits = {
  batchSize: 10,
  maxAttempts: 3,
  retryBaseSeconds: 5,
  retryMaxSeconds: 60,
  leaseSeconds: 60,
  pollIntervalMs: 1000,
};

class FakeHandoff implements OutboxHandoff {
  queue: ClaimedOutboxDelivery[] = [];
  completed: string[] = [];
  retries: Array<{ id: string; error: string; delaySeconds: number }> = [];
  deadRows: string[] = [];
  superseded = new Set<string>();

  decode(payloadEncrypted: string): DeliveryPayload {
    return JSON.parse(payloadEncrypted) as DeliveryPayload;
  }

  async claim(_workerId: string, limit: number): Promise<ClaimedOutboxDelivery[]> {
    return this.queue.splice(0, limit);
  }

  async complete(id: string): Promise<boolean> {
    this.completed.push(id);
    return !this.superseded.has(id);
  }

  async retry(id: string, error: string, delaySeconds: number): Promise<void> {
    this.retries.push({ id, error, delaySeconds });
  }

  async dead(id: string): Promise<void> {
    this.deadRows.push(id);
  }
}

class FakeRepository implements NotificationRepository {
  readonly rows = new Map<string, DeliveryRow>();
  failUpsert = false;

  async upsertFromOutbox(input: CreateDeliveryRecord, now: Date): Promise<DeliveryRow> {
    if (this.failUpsert) {
      throw new Error('database unavailable');
    }

    for (const row of this.rows.values()) {
      if (row.outboxId === input.outboxId) {
        return row;
      }
    }

    const row: DeliveryRow = {
      id: randomUUID(),
      outboxId: input.outboxId,
      verificationId: input.verificationId,
      clientId: input.clientId,
      provider: input.provider,
      payloadEncrypted: input.payloadEncrypted,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: input.maxAttempts,
      nextAttemptAt: now,
      claimedAt: null,
      providerMessageId: null,
      lastError: null,
      sentAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.rows.set(row.id, row);
    return row;
  }

  async claimDue(_w: string, limit: number, now: Date): Promise<DeliveryRow[]> {
    const due = [...this.rows.values()]
      .filter((row) => row.status === 'PENDING' && row.nextAttemptAt.getTime() <= now.getTime())
      .slice(0, limit);

    for (const row of due) {
      row.status = 'SENDING';
      row.attempts += 1;
      row.claimedAt = now;
    }

    return due;
  }

  async markSent(id: string, providerMessageId: string, now: Date): Promise<void> {
    const row = this.rows.get(id);

    if (row) {
      row.status = 'SENT';
      row.providerMessageId = providerMessageId;
      row.sentAt = now;
    }
  }

  async markAttemptFailed(
    id: string,
    error: string,
    dead: boolean,
    nextAttemptAt: Date,
    _now: Date,
  ): Promise<void> {
    const row = this.rows.get(id);

    if (row) {
      row.status = dead ? 'DEAD' : 'PENDING';
      row.lastError = error;
      row.nextAttemptAt = nextAttemptAt;
      row.claimedAt = null;
    }
  }

  async markSuperseded(id: string): Promise<void> {
    const row = this.rows.get(id);

    if (row) {
      row.status = 'SUPERSEDED';
    }
  }

  async findById(id: string): Promise<DeliveryRow | null> {
    return this.rows.get(id) ?? null;
  }

  async listByClient(clientId: string, query: DeliveryListQuery): Promise<DeliveryRow[]> {
    return [...this.rows.values()]
      .filter((row) => row.clientId === clientId)
      .filter((row) => {
        if (query.before === undefined) {
          return true;
        }

        const before = query.before;

        if (row.createdAt.getTime() !== before.createdAt.getTime()) {
          return row.createdAt.getTime() < before.createdAt.getTime();
        }

        return row.id < before.id;
      })
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, query.limit);
  }

  async backlog() {
    return { pending: 0, sending: 0, dead: 0, oldestPendingAt: null };
  }

  async purgeBefore(): Promise<number> {
    return 0;
  }

  only(): DeliveryRow {
    const [row] = [...this.rows.values()];
    if (!row) {
      throw new Error('expected one delivery row');
    }
    return row;
  }
}

class FakeProvider implements EmailProvider {
  readonly name = 'fake';
  readonly sent: EmailMessage[] = [];
  failNext = false;

  async send(message: EmailMessage): Promise<SendResult> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('provider down');
    }

    this.sent.push(message);
    return { id: `message-${this.sent.length}` };
  }
}

function claimed(overrides: Partial<DeliveryPayload> = {}): ClaimedOutboxDelivery {
  const payload: DeliveryPayload = {
    verificationId: VERIFICATION_ID,
    clientId: CLIENT_ID,
    to: 'user@example.test',
    code: '123456',
    expiresAt: '2026-01-01T00:05:00.000Z',
    ...overrides,
  };

  return {
    id: randomUUID(),
    verificationId: payload.verificationId,
    payloadEncrypted: JSON.stringify(payload),
    payload,
    attempts: 1,
  };
}

function build(overrides: Partial<DeliveryLimits> = {}) {
  const handoff = new FakeHandoff();
  const repository = new FakeRepository();
  const provider = new FakeProvider();
  const limited: DeliveryLimits = { ...LIMITS, ...overrides };
  let current = NOW;
  const usage: UsageEvent[] = [];
  const outcomes: Array<{ outcome: string; provider: string }> = [];

  const worker = new DeliveryWorker({
    handoff,
    repository,
    provider,
    limits: limited,
    workerId: 'worker-test',
    defaultBrandName: 'Commander Auth',
    getBranding: async (clientId) =>
      clientId === CLIENT_ID ? { name: 'Acme', brandColor: '#123456' } : null,
    recordUsage: async (event) => {
      usage.push(event);
    },
    onDeliveryAttempt: (outcome, providerName) => {
      outcomes.push({ outcome, provider: providerName });
    },
    now: () => current,
  });

  return {
    worker,
    handoff,
    repository,
    provider,
    usage,
    outcomes,
    advance(seconds: number) {
      current = new Date(current.getTime() + seconds * 1000);
    },
  };
}

describe('DeliveryWorker', () => {
  it('hands off an outbox row and sends the branded email', async () => {
    const { worker, handoff, repository, provider, usage } = build();
    const claim = claimed();
    handoff.queue.push(claim);

    const result = await worker.tick();

    expect(result).toEqual({ handedOff: 1, sent: 1, failed: 0 });
    expect(handoff.completed).toEqual([claim.id]);

    const row = repository.only();
    expect(row.status).toBe('SENT');
    expect(row.providerMessageId).toBe('message-1');
    expect(row.sentAt?.getTime()).toBe(NOW.getTime());
    expect(row.payloadEncrypted).toBe(claim.payloadEncrypted);

    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]?.to).toBe('user@example.test');
    expect(provider.sent[0]?.subject).toBe('123456 is your Acme verification code');
    expect(usage).toEqual([
      { clientId: CLIENT_ID, type: 'email.sent', verificationId: VERIFICATION_ID },
    ]);
  });

  it('does not send when the code was used or rotated before completion', async () => {
    const { worker, handoff, repository, provider } = build();
    const claim = claimed();
    handoff.queue.push(claim);
    handoff.superseded.add(claim.id);

    const result = await worker.tick();

    expect(result).toEqual({ handedOff: 1, sent: 0, failed: 0 });
    expect(repository.only().status).toBe('SUPERSEDED');
    expect(provider.sent).toHaveLength(0);
  });

  it('retries a provider failure with exponential backoff', async () => {
    const { worker, handoff, repository, provider, advance } = build();
    handoff.queue.push(claimed());
    provider.failNext = true;

    const first = await worker.tick();

    expect(first).toEqual({ handedOff: 1, sent: 0, failed: 1 });

    const row = repository.only();
    expect(row.status).toBe('PENDING');
    expect(row.attempts).toBe(1);
    expect(row.lastError).toBe('provider down');
    expect(row.nextAttemptAt.getTime()).toBe(NOW.getTime() + 5_000);

    // Not due yet.
    expect((await worker.tick()).sent).toBe(0);

    advance(5);

    const second = await worker.tick();

    expect(second.sent).toBe(1);
    expect(repository.only().status).toBe('SENT');
    expect(repository.only().attempts).toBe(2);
  });

  it('marks the delivery dead once provider attempts are exhausted', async () => {
    const { worker, handoff, repository, provider, usage } = build({ maxAttempts: 1 });
    handoff.queue.push(claimed());
    provider.failNext = true;

    const result = await worker.tick();

    expect(result.failed).toBe(1);
    expect(repository.only().status).toBe('DEAD');
    expect(repository.only().lastError).toBe('provider down');
    expect(usage).toEqual([
      { clientId: CLIENT_ID, type: 'email.failed', verificationId: VERIFICATION_ID },
    ]);
  });

  it('returns the outbox row to the queue when persisting the delivery fails', async () => {
    const { worker, handoff, repository, provider } = build();
    const claim = claimed();
    handoff.queue.push(claim);
    repository.failUpsert = true;

    const result = await worker.tick();

    expect(result).toEqual({ handedOff: 0, sent: 0, failed: 0 });
    expect(handoff.retries).toEqual([
      { id: claim.id, error: 'database unavailable', delaySeconds: 5 },
    ]);
    expect(handoff.completed).toHaveLength(0);
    expect(provider.sent).toHaveLength(0);
  });

  it('does not queue the same outbox row twice', async () => {
    const { worker, handoff, repository, provider } = build();
    const claim = claimed();
    handoff.queue.push(claim);

    await worker.tick();
    await worker.tick();

    expect(repository.rows.size).toBe(1);
    expect(provider.sent).toHaveLength(1);
  });

  it('reports sent, retry, and dead outcomes for metrics', async () => {
    const sent = build();
    sent.handoff.queue.push(claimed());
    await sent.worker.tick();
    expect(sent.outcomes).toEqual([{ outcome: 'sent', provider: 'fake' }]);

    const retry = build();
    retry.handoff.queue.push(claimed());
    retry.provider.failNext = true;
    await retry.worker.tick();
    expect(retry.outcomes).toEqual([{ outcome: 'retry', provider: 'fake' }]);

    const dead = build({ maxAttempts: 1 });
    dead.handoff.queue.push(claimed());
    dead.provider.failNext = true;
    await dead.worker.tick();
    expect(dead.outcomes).toEqual([{ outcome: 'dead', provider: 'fake' }]);
  });
});
