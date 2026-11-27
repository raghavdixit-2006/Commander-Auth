/**
 * Operational contracts shared by the worker, the retention job, and the
 * standalone ops check. Kept in `platform/` so no module has to import another
 * module's internals to report health.
 */

/** Redis key written by the delivery worker with a short TTL. */
export const WORKER_HEARTBEAT_KEY = 'otpaas:worker:heartbeat';

export interface OutboxBacklog {
  pending: number;
  claimed: number;
  dead: number;
  oldestPendingAt: Date | null;
}

export interface DeliveryBacklog {
  pending: number;
  sending: number;
  dead: number;
  oldestPendingAt: Date | null;
}

export interface OpsSnapshot {
  /** Seconds since the worker last refreshed its heartbeat; null if absent. */
  heartbeatAgeSeconds: number | null;
  outbox: {
    pending: number;
    claimed: number;
    dead: number;
    oldestPendingAgeSeconds: number | null;
  };
  deliveries: {
    pending: number;
    sending: number;
    dead: number;
    oldestPendingAgeSeconds: number | null;
  };
}

export interface OpsThresholds {
  heartbeatStaleSeconds: number;
  backlogWarnSeconds: number;
}

export interface OpsVerdict {
  ok: boolean;
  problems: string[];
  warnings: string[];
}

/**
 * Turns a snapshot into an exit-code decision.
 *
 * A missing or stale heartbeat means no worker is making progress. An aged
 * `PENDING` outbox row means handoffs are stuck. Pending deliveries are not
 * treated as a backlog because provider backoff is expected; `DEAD` rows are
 * reported as warnings so a monitoring prompt can distinguish "broken" from
 * "needs a human eventually".
 */
export function evaluateOps(snapshot: OpsSnapshot, thresholds: OpsThresholds): OpsVerdict {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (snapshot.heartbeatAgeSeconds === null) {
    problems.push('delivery worker heartbeat is missing');
  } else if (snapshot.heartbeatAgeSeconds > thresholds.heartbeatStaleSeconds) {
    problems.push(
      `delivery worker heartbeat is ${snapshot.heartbeatAgeSeconds}s old (limit ${thresholds.heartbeatStaleSeconds}s)`,
    );
  }

  if (
    snapshot.outbox.oldestPendingAgeSeconds !== null &&
    snapshot.outbox.oldestPendingAgeSeconds > thresholds.backlogWarnSeconds
  ) {
    problems.push(
      `outbox has a pending row ${snapshot.outbox.oldestPendingAgeSeconds}s old (limit ${thresholds.backlogWarnSeconds}s)`,
    );
  }

  if (snapshot.outbox.dead > 0) {
    warnings.push(`${snapshot.outbox.dead} outbox row(s) are DEAD`);
  }

  if (snapshot.deliveries.dead > 0) {
    warnings.push(`${snapshot.deliveries.dead} email delivery row(s) are DEAD`);
  }

  return { ok: problems.length === 0, problems, warnings };
}

export function ageSeconds(value: Date | null, now: Date): number | null {
  return value === null ? null : Math.max(0, Math.floor((now.getTime() - value.getTime()) / 1000));
}
