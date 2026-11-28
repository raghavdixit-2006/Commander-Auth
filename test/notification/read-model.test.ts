import { describe, expect, it } from 'vitest';
import { NotificationReadService } from '../../src/modules/notification/internal/read-model.js';
import type { DeliveryListQuery } from '../../src/modules/notification/internal/repository.js';
import type { DeliveryRow } from '../../src/modules/notification/internal/schema.js';
import { decodeCursor, encodeCursor } from '../../src/platform/pagination.js';

const CLIENT_ID = '00000000-0000-4000-8000-000000000001';

function row(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return {
    id: '00000000-0000-4000-8000-0000000000a1',
    outboxId: '00000000-0000-4000-8000-0000000000b1',
    verificationId: '00000000-0000-4000-8000-0000000000c1',
    clientId: CLIENT_ID,
    provider: 'mailpit',
    payloadEncrypted: 'v1.top-secret',
    status: 'SENT',
    attempts: 1,
    maxAttempts: 5,
    nextAttemptAt: new Date('2026-01-01T00:00:00.000Z'),
    claimedAt: null,
    providerMessageId: 'provider-message-1',
    lastError: null,
    sentAt: new Date('2026-01-01T00:00:01.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:02.000Z'),
    ...overrides,
  };
}

class FakeDeliveryRepository {
  rows: DeliveryRow[] = [];
  lastQuery?: DeliveryListQuery & { clientId: string };

  async listByClient(clientId: string, query: DeliveryListQuery): Promise<DeliveryRow[]> {
    this.lastQuery = { clientId, ...query };
    return this.rows.slice(0, query.limit);
  }
}

function build() {
  const repository = new FakeDeliveryRepository();
  const service = new NotificationReadService(repository);

  return { service, repository };
}

describe('NotificationReadService.list', () => {
  it('projects safe fields and asks for one extra row', async () => {
    const { service, repository } = build();
    repository.rows = [row()];

    const page = await service.list(CLIENT_ID, {});

    expect(page.items).toEqual([
      {
        id: '00000000-0000-4000-8000-0000000000a1',
        verificationId: '00000000-0000-4000-8000-0000000000c1',
        provider: 'mailpit',
        status: 'SENT',
        attempts: 1,
        maxAttempts: 5,
        lastError: null,
        nextAttemptAt: '2026-01-01T00:00:00.000Z',
        sentAt: '2026-01-01T00:00:01.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:02.000Z',
      },
    ]);
    expect(page.items[0]).not.toHaveProperty('payloadEncrypted');
    expect(page.items[0]).not.toHaveProperty('outboxId');
    expect(repository.lastQuery).toMatchObject({ clientId: CLIENT_ID, limit: 21 });
  });

  it('returns a cursor for the last row of a full page', async () => {
    const { service, repository } = build();
    const first = row({
      id: '00000000-0000-4000-8000-0000000000a3',
      createdAt: new Date('2026-01-03T00:00:00.000Z'),
    });
    const second = row({
      id: '00000000-0000-4000-8000-0000000000a2',
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const third = row({
      id: '00000000-0000-4000-8000-0000000000a1',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    repository.rows = [first, second, third];

    const page = await service.list(CLIENT_ID, { limit: '2' });

    expect(page.items.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(page.nextCursor).not.toBeNull();
    expect(decodeCursor(page.nextCursor ?? '')).toEqual({
      createdAt: second.createdAt,
      id: second.id,
    });
  });

  it('returns a null cursor on the last page', async () => {
    const { service, repository } = build();
    repository.rows = [row()];

    const page = await service.list(CLIENT_ID, { limit: '2' });

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
  });

  it('passes a decoded cursor through as `before`', async () => {
    const { service, repository } = build();
    const cursor = encodeCursor({
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      id: '00000000-0000-4000-8000-0000000000a2',
    });

    await service.list(CLIENT_ID, { cursor });

    expect(repository.lastQuery?.before).toEqual({
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      id: '00000000-0000-4000-8000-0000000000a2',
    });
  });

  it('rejects a malformed cursor with 400', async () => {
    const { service } = build();

    await expect(service.list(CLIENT_ID, { cursor: 'not-a-cursor' })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it.each([
    ['zero', '0'],
    ['above the maximum', '101'],
    ['not a number', 'abc'],
  ])('rejects a limit that is %s', async (_label, limit) => {
    const { service } = build();

    await expect(service.list(CLIENT_ID, { limit })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
