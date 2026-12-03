import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { UsageEventType } from '../../../platform/usage.js';
import { type NewUsageEventRow, usageEvents } from './schema.js';

export type UsageSeriesInterval = 'hour' | 'day';

export interface TypeCount {
  type: UsageEventType;
  count: number;
}

export interface SeriesCount extends TypeCount {
  /** Start of the UTC bucket this count belongs to. */
  bucket: Date;
}

export interface UsageRepository {
  /** Batched so a future flush can share one round trip. */
  insert(events: NewUsageEventRow[]): Promise<void>;
  countByType(clientId: string, from: Date, to: Date): Promise<TypeCount[]>;
  /** Counts grouped by UTC hour or day. Buckets with no events are omitted. */
  seriesByType(
    clientId: string,
    from: Date,
    to: Date,
    interval: UsageSeriesInterval,
  ): Promise<SeriesCount[]>;
  /** Deletes at most `limit` events older than `cutoff`; returns the count. */
  purgeBefore(cutoff: Date, limit: number): Promise<number>;
}

export class DrizzleUsageRepository implements UsageRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async insert(events: NewUsageEventRow[]): Promise<void> {
    if (events.length === 0) {
      return;
    }

    await this.db.insert(usageEvents).values(events);
  }

  async countByType(clientId: string, from: Date, to: Date): Promise<TypeCount[]> {
    const rows = await this.db
      .select({ type: usageEvents.type, count: sql<number>`count(*)::int` })
      .from(usageEvents)
      .where(
        and(
          eq(usageEvents.clientId, clientId),
          gte(usageEvents.occurredAt, from),
          lte(usageEvents.occurredAt, to),
        ),
      )
      .groupBy(usageEvents.type);

    return rows.map((row) => ({ type: row.type, count: Number(row.count) }));
  }

  async seriesByType(
    clientId: string,
    from: Date,
    to: Date,
    interval: UsageSeriesInterval,
  ): Promise<SeriesCount[]> {
    // A bound parameter is a distinct expression in SELECT, GROUP BY and ORDER
    // BY, so Postgres rejects the selected bucket as ungrouped. Inline the
    // validated unit to keep the three clauses identical.
    const unit = interval === 'hour' ? sql`'hour'` : sql`'day'`;
    const bucket = sql<Date>`date_trunc(${unit}, ${usageEvents.occurredAt}, 'UTC')`;

    const rows = await this.db
      .select({
        bucket,
        type: usageEvents.type,
        count: sql<number>`count(*)::int`,
      })
      .from(usageEvents)
      .where(
        and(
          eq(usageEvents.clientId, clientId),
          gte(usageEvents.occurredAt, from),
          lte(usageEvents.occurredAt, to),
        ),
      )
      .groupBy(bucket, usageEvents.type)
      .orderBy(asc(bucket));

    return rows.map((row) => ({
      bucket: new Date(row.bucket),
      type: row.type,
      count: Number(row.count),
    }));
  }

  async purgeBefore(cutoff: Date, limit: number): Promise<number> {
    const rows = await this.db
      .delete(usageEvents)
      .where(
        inArray(
          usageEvents.id,
          this.db
            .select({ id: usageEvents.id })
            .from(usageEvents)
            .where(lt(usageEvents.occurredAt, cutoff))
            .orderBy(usageEvents.occurredAt)
            .limit(limit),
        ),
      )
      .returning({ id: usageEvents.id });

    return rows.length;
  }
}
