import { describe, expect, it } from 'vitest';
import type { TypeCount, UsageRepository } from '../../src/modules/usage/internal/repository.js';
import type { NewUsageEventRow } from '../../src/modules/usage/internal/schema.js';
import { UsageService } from '../../src/modules/usage/internal/service.js';

const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-02-01T00:00:00.000Z');

class FakeUsageRepository implements UsageRepository {
  readonly inserted: NewUsageEventRow[] = [];
  counts: TypeCount[] = [];
  lastQuery?: { clientId: string; from: Date; to: Date };

  async insert(events: NewUsageEventRow[]): Promise<void> {
    this.inserted.push(...events);
  }

  async countByType(clientId: string, from: Date, to: Date): Promise<TypeCount[]> {
    this.lastQuery = { clientId, from, to };
    return this.counts;
  }

  async purgeBefore(): Promise<number> {
    return 0;
  }
}

function build() {
  const repository = new FakeUsageRepository();
  const service = new UsageService({ repository, now: () => NOW });

  return { service, repository };
}

describe('UsageService.record', () => {
  it('stamps the clock and keeps correlation metadata', async () => {
    const { service, repository } = build();

    await service.record({
      clientId: CLIENT_ID,
      type: 'otp.verified',
      verificationId: '00000000-0000-4000-8000-0000000000aa',
      metadata: { channel: 'email' },
    });

    expect(repository.inserted).toHaveLength(1);
    expect(repository.inserted[0]).toMatchObject({
      clientId: CLIENT_ID,
      type: 'otp.verified',
      verificationId: '00000000-0000-4000-8000-0000000000aa',
      metadata: { channel: 'email' },
      occurredAt: NOW,
    });
  });
});

describe('UsageService.summary', () => {
  it('zero-fills every event type and sums the total', async () => {
    const { service, repository } = build();
    repository.counts = [
      { type: 'otp.generated', count: 4 },
      { type: 'otp.verified', count: 3 },
      { type: 'email.sent', count: 4 },
    ];

    const summary = await service.summary(CLIENT_ID, {});

    expect(summary.counts).toEqual({
      'otp.generated': 4,
      'otp.resent': 0,
      'otp.verified': 3,
      'email.sent': 4,
      'email.failed': 0,
    });
    expect(summary.total).toBe(11);
    expect(summary.from).toBe('2026-01-02T00:00:00.000Z');
    expect(summary.to).toBe(NOW.toISOString());
    expect(repository.lastQuery).toMatchObject({ clientId: CLIENT_ID });
  });

  it('accepts an explicit range and scopes it to the caller', async () => {
    const { service, repository } = build();

    const summary = await service.summary(CLIENT_ID, {
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-31T00:00:00.000Z',
    });

    expect(summary.from).toBe('2026-01-01T00:00:00.000Z');
    expect(summary.to).toBe('2026-01-31T00:00:00.000Z');
    expect(repository.lastQuery).toMatchObject({
      clientId: CLIENT_ID,
      from: new Date('2026-01-01T00:00:00.000Z'),
      to: new Date('2026-01-31T00:00:00.000Z'),
    });
  });

  it.each([
    ['a malformed date', { from: 'not-a-date' }],
    ['from after to', { from: '2026-02-02T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' }],
    [
      'a window longer than a year',
      { from: '2024-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' },
    ],
  ])('rejects %s with 400', async (_label, query) => {
    const { service } = build();

    await expect(service.summary(CLIENT_ID, query)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
