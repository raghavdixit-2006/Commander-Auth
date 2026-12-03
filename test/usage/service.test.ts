import { describe, expect, it } from 'vitest';
import type {
  SeriesCount,
  TypeCount,
  UsageRepository,
  UsageSeriesInterval,
} from '../../src/modules/usage/internal/repository.js';
import type { NewUsageEventRow } from '../../src/modules/usage/internal/schema.js';
import { UsageService } from '../../src/modules/usage/internal/service.js';

const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-02-01T00:00:00.000Z');

class FakeUsageRepository implements UsageRepository {
  readonly inserted: NewUsageEventRow[] = [];
  counts: TypeCount[] = [];
  series: SeriesCount[] = [];
  lastQuery?: { clientId: string; from: Date; to: Date };
  lastSeriesQuery?: {
    clientId: string;
    from: Date;
    to: Date;
    interval: UsageSeriesInterval;
  };

  async insert(events: NewUsageEventRow[]): Promise<void> {
    this.inserted.push(...events);
  }

  async countByType(clientId: string, from: Date, to: Date): Promise<TypeCount[]> {
    this.lastQuery = { clientId, from, to };
    return this.counts;
  }

  async seriesByType(
    clientId: string,
    from: Date,
    to: Date,
    interval: UsageSeriesInterval,
  ): Promise<SeriesCount[]> {
    this.lastSeriesQuery = { clientId, from, to, interval };
    return this.series;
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

describe('UsageService.series', () => {
  it('fills empty UTC buckets and zero-fills every event type', async () => {
    const { service, repository } = build();
    repository.series = [
      { bucket: new Date('2026-01-31T22:00:00.000Z'), type: 'otp.generated', count: 2 },
      { bucket: new Date('2026-01-31T22:00:00.000Z'), type: 'otp.verified', count: 1 },
    ];

    const series = await service.series(CLIENT_ID, {
      from: '2026-01-31T21:30:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
      interval: 'hour',
    });

    expect(series.interval).toBe('hour');
    expect(series.points.map((point) => point.bucket)).toEqual([
      '2026-01-31T21:00:00.000Z',
      '2026-01-31T22:00:00.000Z',
      '2026-01-31T23:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
    ]);
    expect(series.points[0]?.counts).toEqual({
      'otp.generated': 0,
      'otp.resent': 0,
      'otp.verified': 0,
      'email.sent': 0,
      'email.failed': 0,
    });
    expect(series.points[1]?.counts).toMatchObject({
      'otp.generated': 2,
      'otp.verified': 1,
      'otp.resent': 0,
    });
    expect(repository.lastSeriesQuery).toMatchObject({
      clientId: CLIENT_ID,
      interval: 'hour',
    });
  });

  it('defaults to a daily interval and aligns the first bucket to UTC midnight', async () => {
    const { service, repository } = build();

    const series = await service.series(CLIENT_ID, {
      from: '2026-01-29T12:34:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
    });

    expect(series.interval).toBe('day');
    expect(series.points.map((point) => point.bucket)).toEqual([
      '2026-01-29T00:00:00.000Z',
      '2026-01-30T00:00:00.000Z',
      '2026-01-31T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
    ]);
    expect(repository.lastSeriesQuery?.interval).toBe('day');
  });

  it('rejects an hourly series longer than seven days', async () => {
    const { service } = build();

    await expect(
      service.series(CLIENT_ID, {
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-09T00:00:00.000Z',
        interval: 'hour',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it.each([
    ['an unknown interval', { interval: 'week' }],
    ['from after to', { from: '2026-02-02T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' }],
    [
      'a window longer than a year',
      { from: '2024-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' },
    ],
  ])('rejects %s with 400', async (_label, query) => {
    const { service } = build();

    await expect(service.series(CLIENT_ID, query)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
