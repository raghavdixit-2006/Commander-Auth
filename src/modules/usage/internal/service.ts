import { z } from 'zod';
import { AppError } from '../../../platform/errors.js';
import { invalidQuery } from '../../../platform/pagination.js';
import {
  USAGE_EVENT_TYPES,
  type UsageEvent,
  type UsageEventType,
} from '../../../platform/usage.js';
import type { SeriesCount, UsageRepository, UsageSeriesInterval } from './repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;
const MAX_HOURLY_WINDOW_DAYS = 7;

export const usageSummaryQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const usageSeriesQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  interval: z.enum(['hour', 'day']).default('day'),
});

export interface UsageSummary {
  clientId: string;
  from: string;
  to: string;
  total: number;
  counts: Record<UsageEventType, number>;
}

export interface UsageSeriesPoint {
  bucket: string;
  counts: Record<UsageEventType, number>;
}

export interface UsageSeries {
  clientId: string;
  from: string;
  to: string;
  interval: UsageSeriesInterval;
  points: UsageSeriesPoint[];
}

function emptyCounts(): Record<UsageEventType, number> {
  return Object.fromEntries(USAGE_EVENT_TYPES.map((type) => [type, 0])) as Record<
    UsageEventType,
    number
  >;
}

/** UTC floor so buckets line up with the `date_trunc(..., 'UTC')` query. */
function floorBucket(date: Date, interval: UsageSeriesInterval): Date {
  const copy = new Date(date.getTime());

  if (interval === 'day') {
    copy.setUTCHours(0, 0, 0, 0);
  } else {
    copy.setUTCMinutes(0, 0, 0);
  }

  return copy;
}

/**
 * The SQL omits empty buckets. A chart needs a continuous axis, so fill the
 * gaps here rather than making the browser guess where the holes are.
 */
function fillSeries(
  rows: SeriesCount[],
  from: Date,
  to: Date,
  interval: UsageSeriesInterval,
): UsageSeriesPoint[] {
  const byBucket = new Map<number, Record<UsageEventType, number>>();

  for (const row of rows) {
    const key = row.bucket.getTime();
    const counts = byBucket.get(key) ?? emptyCounts();
    counts[row.type] = row.count;
    byBucket.set(key, counts);
  }

  const step = interval === 'day' ? DAY_MS : HOUR_MS;
  const end = to.getTime();
  const points: UsageSeriesPoint[] = [];

  for (let time = floorBucket(from, interval).getTime(); time <= end; time += step) {
    points.push({
      bucket: new Date(time).toISOString(),
      counts: byBucket.get(time) ?? emptyCounts(),
    });
  }

  return points;
}

export interface UsageServiceOptions {
  repository: UsageRepository;
  now?: () => Date;
}

export class UsageService {
  private readonly repository: UsageRepository;
  private readonly now: () => Date;

  constructor(options: UsageServiceOptions) {
    this.repository = options.repository;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Fail-open by design: callers fire this without awaiting and only report
   * the error. A metrics write must never fail an OTP request.
   */
  async record(event: UsageEvent): Promise<void> {
    await this.repository.insert([
      {
        clientId: event.clientId,
        type: event.type,
        verificationId: event.verificationId ?? null,
        metadata: event.metadata ?? null,
        occurredAt: event.occurredAt ?? this.now(),
      },
    ]);
  }

  async summary(clientId: string, query: unknown): Promise<UsageSummary> {
    const parsed = usageSummaryQuerySchema.safeParse(query);

    if (!parsed.success) {
      throw invalidQuery(parsed.error);
    }

    const { from, to } = this.resolveWindow(parsed.data.from, parsed.data.to);
    const rows = await this.repository.countByType(clientId, from, to);
    const counts = emptyCounts();

    for (const row of rows) {
      counts[row.type] = row.count;
    }

    return {
      clientId,
      from: from.toISOString(),
      to: to.toISOString(),
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
      counts,
    };
  }

  async series(clientId: string, query: unknown): Promise<UsageSeries> {
    const parsed = usageSeriesQuerySchema.safeParse(query);

    if (!parsed.success) {
      throw invalidQuery(parsed.error);
    }

    const { from, to } = this.resolveWindow(parsed.data.from, parsed.data.to);

    if (
      parsed.data.interval === 'hour' &&
      to.getTime() - from.getTime() > MAX_HOURLY_WINDOW_DAYS * DAY_MS
    ) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: `An hourly series cannot span more than ${MAX_HOURLY_WINDOW_DAYS} days.`,
      });
    }

    const rows = await this.repository.seriesByType(clientId, from, to, parsed.data.interval);

    return {
      clientId,
      from: from.toISOString(),
      to: to.toISOString(),
      interval: parsed.data.interval,
      points: fillSeries(rows, from, to, parsed.data.interval),
    };
  }

  private resolveWindow(from: Date | undefined, to: Date | undefined): { from: Date; to: Date } {
    const resolvedTo = to ?? this.now();
    const resolvedFrom = from ?? new Date(resolvedTo.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS);

    if (resolvedFrom.getTime() > resolvedTo.getTime()) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: '`from` must be before `to`.',
      });
    }

    if (resolvedTo.getTime() - resolvedFrom.getTime() > MAX_WINDOW_DAYS * DAY_MS) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: `The usage window cannot exceed ${MAX_WINDOW_DAYS} days.`,
      });
    }

    return { from: resolvedFrom, to: resolvedTo };
  }
}
