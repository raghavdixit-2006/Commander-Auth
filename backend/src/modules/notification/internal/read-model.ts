import { z } from 'zod';
import {
  DEFAULT_PAGE_SIZE,
  decodeCursor,
  encodeCursor,
  invalidCursor,
  invalidQuery,
  MAX_PAGE_SIZE,
  type PageCursor,
} from '../../../platform/pagination.js';
import type { NotificationRepository } from './repository.js';
import type { DeliveryRow, DeliveryStatus } from './schema.js';

export const deliveryListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z.string().min(1).optional(),
});

/**
 * Safe projection for the tenant dashboard. The encrypted payload, outbox id,
 * and recipient never leave the module through this surface.
 */
export interface DeliveryListItem {
  id: string;
  verificationId: string;
  provider: string;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryListPage {
  items: DeliveryListItem[];
  nextCursor: string | null;
}

function toItem(row: DeliveryRow): DeliveryListItem {
  return {
    id: row.id,
    verificationId: row.verificationId,
    provider: row.provider,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Read-only delivery listing. Kept separate from the worker factory so the API
 * process can serve the dashboard without constructing a provider or starting
 * a delivery loop.
 */
export class NotificationReadService {
  constructor(private readonly repository: Pick<NotificationRepository, 'listByClient'>) {}

  async list(clientId: string, query: unknown): Promise<DeliveryListPage> {
    const parsed = deliveryListQuerySchema.safeParse(query);

    if (!parsed.success) {
      throw invalidQuery(parsed.error);
    }

    let before: PageCursor | undefined;

    if (parsed.data.cursor !== undefined) {
      const decoded = decodeCursor(parsed.data.cursor);

      if (!decoded) {
        throw invalidCursor();
      }

      before = decoded;
    }

    const rows = await this.repository.listByClient(clientId, {
      limit: parsed.data.limit + 1,
      ...(before !== undefined ? { before } : {}),
    });

    const page = rows.slice(0, parsed.data.limit);
    const last = page.at(-1);

    return {
      items: page.map(toItem),
      nextCursor:
        rows.length > parsed.data.limit && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }
}
