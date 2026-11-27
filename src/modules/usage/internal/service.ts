import { z } from 'zod';
import { AppError } from '../../../platform/errors.js';
import {
  USAGE_EVENT_TYPES,
  type UsageEvent,
  type UsageEventType,
} from '../../../platform/usage.js';
import type { UsageRepository } from './repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;

export const usageSummaryQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export interface UsageSummary {
  clientId: string;
  from: string;
  to: string;
  total: number;
  counts: Record<UsageEventType, number>;
}

function emptyCounts(): Record<UsageEventType, number> {
  return Object.fromEntries(USAGE_EVENT_TYPES.map((type) => [type, 0])) as Record<
    UsageEventType,
    number
  >;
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
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Invalid query parameters.',
        errors: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.') || '(query)',
          message: issue.message,
        })),
      });
    }

    const to = parsed.data.to ?? this.now();
    const from = parsed.data.from ?? new Date(to.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS);

    if (from.getTime() > to.getTime()) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: '`from` must be before `to`.',
      });
    }

    if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * DAY_MS) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: `The usage window cannot exceed ${MAX_WINDOW_DAYS} days.`,
      });
    }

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
}
