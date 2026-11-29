import { describe, expect, it } from 'vitest';
import {
  type ClientsRepository,
  DuplicateClientError,
  type NewClientRecord,
  type UpdateClientProfileRecord,
} from '../../src/modules/clients/internal/repository.js';
import type { Client } from '../../src/modules/clients/internal/schema.js';
import { ClientsService } from '../../src/modules/clients/internal/service.js';
import { AppError } from '../../src/platform/errors.js';

class FakeClientsRepository implements ClientsRepository {
  private readonly rows = new Map<string, Client>();
  private sequence = 0;

  async create(input: NewClientRecord): Promise<Client> {
    for (const row of this.rows.values()) {
      if (row.emailNormalized === input.emailNormalized) {
        throw new DuplicateClientError();
      }
    }

    const now = new Date('2026-01-01T00:00:00.000Z');
    const client: Client = {
      id: `00000000-0000-4000-8000-${String(++this.sequence).padStart(12, '0')}`,
      companyName: input.companyName,
      email: input.email,
      emailNormalized: input.emailNormalized,
      status: 'ACTIVE',
      displayName: input.displayName ?? null,
      logoUrl: input.logoUrl ?? null,
      brandColor: input.brandColor ?? null,
      createdAt: now,
      updatedAt: now,
    };

    this.rows.set(client.id, client);
    return client;
  }

  async findById(id: string): Promise<Client | null> {
    return this.rows.get(id) ?? null;
  }

  async findByIds(ids: string[]): Promise<Client[]> {
    return ids.flatMap((id) => {
      const row = this.rows.get(id);
      return row ? [row] : [];
    });
  }

  async findByEmailNormalized(emailNormalized: string): Promise<Client | null> {
    for (const row of this.rows.values()) {
      if (row.emailNormalized === emailNormalized) {
        return row;
      }
    }
    return null;
  }

  async list(): Promise<Client[]> {
    return [...this.rows.values()];
  }

  async updateProfile(id: string, input: UpdateClientProfileRecord): Promise<Client | null> {
    const row = this.rows.get(id);

    if (!row) {
      return null;
    }

    if (input.displayName !== undefined) {
      row.displayName = input.displayName;
    }
    if (input.logoUrl !== undefined) {
      row.logoUrl = input.logoUrl;
    }
    if (input.brandColor !== undefined) {
      row.brandColor = input.brandColor;
    }

    row.updatedAt = new Date('2026-01-02T00:00:00.000Z');
    return row;
  }
}

class RacingRepository extends FakeClientsRepository {
  override async findByEmailNormalized(): Promise<Client | null> {
    return null;
  }

  override async create(): Promise<Client> {
    throw new DuplicateClientError();
  }
}

const validInput = {
  companyName: 'Acme Corporation',
  email: 'Admin@Acme.TEST',
  brandColor: '#2563EB',
};

describe('ClientsService', () => {
  it('creates a client and normalizes the email', async () => {
    const service = new ClientsService(new FakeClientsRepository());

    const profile = await service.createClient(validInput);

    expect(profile.companyName).toBe('Acme Corporation');
    expect(profile.email).toBe('Admin@Acme.TEST');
    expect(profile.status).toBe('ACTIVE');
    expect(profile.brandColor).toBe('#2563EB');
    expect(profile.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('finds a client by email regardless of case and whitespace', async () => {
    const service = new ClientsService(new FakeClientsRepository());
    await service.createClient(validInput);

    const found = await service.findClientByEmail('  admin@acme.test  ');

    expect(found?.email).toBe('Admin@Acme.TEST');
  });

  it('rejects a duplicate email with 409', async () => {
    const service = new ClientsService(new FakeClientsRepository());
    await service.createClient(validInput);

    await expect(service.createClient(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'CLIENT_ALREADY_EXISTS',
    });
  });

  it('translates a unique-constraint race into 409', async () => {
    const service = new ClientsService(new RacingRepository());

    await expect(service.createClient(validInput)).rejects.toMatchObject({
      status: 409,
      code: 'CLIENT_ALREADY_EXISTS',
    });
  });

  it('returns 404 for an unknown client', async () => {
    const service = new ClientsService(new FakeClientsRepository());

    await expect(service.getClient('00000000-0000-4000-8000-999999999999')).rejects.toMatchObject({
      status: 404,
      code: 'CLIENT_NOT_FOUND',
    });
  });

  it('rejects invalid input with field-level errors', async () => {
    const service = new ClientsService(new FakeClientsRepository());

    try {
      await service.createClient({
        companyName: '',
        email: 'not-an-email',
        brandColor: 'blue',
      });
      expect.unreachable('createClient should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.status).toBe(400);
      expect(appError.code).toBe('VALIDATION_ERROR');
      expect(appError.errors?.map((issue) => issue.path).sort()).toEqual([
        'brandColor',
        'companyName',
        'email',
      ]);
    }
  });

  it('lists clients', async () => {
    const service = new ClientsService(new FakeClientsRepository());
    await service.createClient(validInput);
    await service.createClient({ companyName: 'Globex', email: 'admin@globex.test' });

    const clients = await service.listClients();

    expect(clients).toHaveLength(2);
    expect(clients.map((client) => client.companyName)).toEqual(['Acme Corporation', 'Globex']);
  });
});
