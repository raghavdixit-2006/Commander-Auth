import { describe, expect, it } from 'vitest';
import { ageSeconds, evaluateOps, type OpsSnapshot } from '../src/platform/ops.js';

const THRESHOLDS = { heartbeatStaleSeconds: 60, backlogWarnSeconds: 300 };

function snapshot(overrides: Partial<OpsSnapshot> = {}): OpsSnapshot {
  return {
    heartbeatAgeSeconds: 5,
    outbox: { pending: 0, claimed: 0, dead: 0, oldestPendingAgeSeconds: null },
    deliveries: { pending: 0, sending: 0, dead: 0, oldestPendingAgeSeconds: null },
    ...overrides,
  };
}

describe('evaluateOps', () => {
  it('passes a fresh heartbeat with an empty backlog', () => {
    expect(evaluateOps(snapshot(), THRESHOLDS)).toEqual({
      ok: true,
      problems: [],
      warnings: [],
    });
  });

  it('fails when the worker heartbeat is missing', () => {
    const verdict = evaluateOps(snapshot({ heartbeatAgeSeconds: null }), THRESHOLDS);

    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual(['delivery worker heartbeat is missing']);
  });

  it('fails when the heartbeat is older than the threshold', () => {
    const verdict = evaluateOps(snapshot({ heartbeatAgeSeconds: 61 }), THRESHOLDS);

    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain('61s old');
  });

  it('fails when a pending outbox row is older than the backlog threshold', () => {
    const verdict = evaluateOps(
      snapshot({
        outbox: { pending: 3, claimed: 0, dead: 0, oldestPendingAgeSeconds: 301 },
      }),
      THRESHOLDS,
    );

    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain('pending row 301s old');
  });

  it('does not fail on provider backoff or DEAD rows, but warns about DEAD', () => {
    const verdict = evaluateOps(
      snapshot({
        deliveries: { pending: 10, sending: 2, dead: 4, oldestPendingAgeSeconds: 900 },
      }),
      THRESHOLDS,
    );

    expect(verdict.ok).toBe(true);
    expect(verdict.warnings).toEqual(['4 email delivery row(s) are DEAD']);
  });
});

describe('ageSeconds', () => {
  it('returns null for a missing timestamp', () => {
    expect(ageSeconds(null, new Date())).toBeNull();
  });

  it('clamps a future timestamp to zero', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');

    expect(ageSeconds(new Date('2026-01-01T00:01:00.000Z'), now)).toBe(0);
    expect(ageSeconds(new Date('2025-12-31T23:59:00.000Z'), now)).toBe(60);
  });
});
