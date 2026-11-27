import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { UsageEventType } from '../../../platform/usage.js';
import { type NewUsageEventRow, usageEvents } from './schema.js';

export interface TypeCount {
  type: UsageEventType;
  count: number;
}

export interface UsageRepository {
  /** Batched so a future flush can share one round trip. */
  insert(events: NewUsageEventRow[]): Promise<void>;
  countByType(clientId: string, from: Date, to: Date): Promise<TypeCount[]>;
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
}
