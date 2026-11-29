import { describe, expect, it } from 'vitest';
import {
  type RetentionTarget,
  type RetentionTargets,
  runRetention,
} from '../../src/platform/retention.js';

const NOW = new Date('2026-03-01T00:00:00.000Z');

interface FakeTarget extends RetentionTarget {
  cutoffs: Date[];
}

function target(counts: number[]): FakeTarget {
  const cutoffs: Date[] = [];

  return {
    cutoffs,
    async purgeBefore(cutoff) {
      cutoffs.push(cutoff);
      return counts.shift() ?? 0;
    },
  };
}

function targets(overrides: Partial<RetentionTargets> = {}): RetentionTargets {
  return {
    usage: target([]),
    deliveries: target([]),
    verifications: target([]),
    idempotency: target([]),
    ...overrides,
  };
}

function collectLogs() {
  const entries: Array<{ fields: Record<string, unknown>; message: string }> = [];

  return {
    entries,
    info(fields: Record<string, unknown>, message: string) {
      entries.push({ fields, message });
    },
  };
}

describe('runRetention', () => {
  it('uses each window and returns the deleted totals', async () => {
    const usage = target([3]);
    const deliveries = target([2]);
    const verifications = target([1]);
    const idempotency = target([4]);
    const logger = collectLogs();

    const summary = await runRetention({
      targets: targets({ usage, deliveries, verifications, idempotency }),
      logger,
      usageDays: 90,
      deliveriesDays: 30,
      verificationsDays: 30,
      batchSize: 10,
      now: NOW,
    });

    expect(summary).toEqual({ usage: 3, deliveries: 2, verifications: 1, idempotency: 4 });
    expect(usage.cutoffs[0]?.toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(deliveries.cutoffs[0]?.toISOString()).toBe('2026-01-30T00:00:00.000Z');
    expect(verifications.cutoffs[0]?.toISOString()).toBe('2026-01-30T00:00:00.000Z');
    expect(idempotency.cutoffs[0]?.toISOString()).toBe(NOW.toISOString());
    expect(logger.entries.map((entry) => entry.fields.table)).toEqual([
      'usage.events',
      'notification.email_deliveries',
      'otp.verifications',
      'otp.idempotency_keys',
    ]);
  });

  it('keeps deleting while a batch is full', async () => {
    const usage = target([2, 2, 1]);

    const summary = await runRetention({
      targets: targets({ usage }),
      logger: collectLogs(),
      usageDays: 90,
      deliveriesDays: 30,
      verificationsDays: 30,
      batchSize: 2,
      now: NOW,
    });

    expect(summary.usage).toBe(5);
    expect(usage.cutoffs).toHaveLength(3);
  });

  it('stops after a short batch', async () => {
    const usage = target([1, 99]);

    const summary = await runRetention({
      targets: targets({ usage }),
      logger: collectLogs(),
      usageDays: 90,
      deliveriesDays: 30,
      verificationsDays: 30,
      batchSize: 2,
      now: NOW,
    });

    expect(summary.usage).toBe(1);
    expect(usage.cutoffs).toHaveLength(1);
  });
});
