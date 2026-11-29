import type { ZodError } from 'zod';
import { normalizeEmail } from '../../../platform/email.js';
import { AppError } from '../../../platform/errors.js';
import { type ClientsRepository, DuplicateClientError } from './repository.js';
import {
  type Client,
  type ClientProfile,
  type CreateClientInput,
  createClientInputSchema,
  updateClientProfileInputSchema,
} from './schema.js';

export function toClientProfile(client: Client): ClientProfile {
  return {
    id: client.id,
    companyName: client.companyName,
    email: client.email,
    status: client.status,
    displayName: client.displayName,
    logoUrl: client.logoUrl,
    brandColor: client.brandColor,
    createdAt: client.createdAt.toISOString(),
    updatedAt: client.updatedAt.toISOString(),
  };
}

function alreadyExists(): AppError {
  return new AppError({
    status: 409,
    code: 'CLIENT_ALREADY_EXISTS',
    message: 'A client with this email already exists.',
  });
}

function validationError(error: ZodError): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Invalid client input.',
    errors: error.issues.map((issue) => ({
      path: issue.path.join('.') || '(body)',
      message: issue.message,
    })),
  });
}

export class ClientsService {
  constructor(private readonly repository: ClientsRepository) {}

  async createClient(input: CreateClientInput): Promise<ClientProfile> {
    const parsed = createClientInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const emailNormalized = normalizeEmail(parsed.data.email);

    // Friendly path: most duplicates are caught here with a clean 409.
    // The unique constraint below is the real guarantee under concurrency.
    const existing = await this.repository.findByEmailNormalized(emailNormalized);
    if (existing) {
      throw alreadyExists();
    }

    try {
      const client = await this.repository.create({
        companyName: parsed.data.companyName,
        email: parsed.data.email,
        emailNormalized,
        ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
        ...(parsed.data.logoUrl !== undefined ? { logoUrl: parsed.data.logoUrl } : {}),
        ...(parsed.data.brandColor !== undefined ? { brandColor: parsed.data.brandColor } : {}),
      });

      return toClientProfile(client);
    } catch (error) {
      if (error instanceof DuplicateClientError) {
        throw alreadyExists();
      }
      throw error;
    }
  }

  async getClient(id: string): Promise<ClientProfile> {
    const client = await this.repository.findById(id);

    if (!client) {
      throw new AppError({
        status: 404,
        code: 'CLIENT_NOT_FOUND',
        message: 'Client not found.',
      });
    }

    return toClientProfile(client);
  }

  async findClientById(id: string): Promise<ClientProfile | null> {
    const client = await this.repository.findById(id);
    return client ? toClientProfile(client) : null;
  }

  async findClientsByIds(ids: string[]): Promise<ClientProfile[]> {
    const clients = await this.repository.findByIds(ids);
    return clients.map(toClientProfile);
  }

  async findClientByEmail(email: string): Promise<ClientProfile | null> {
    const client = await this.repository.findByEmailNormalized(normalizeEmail(email));
    return client ? toClientProfile(client) : null;
  }

  async updateProfile(clientId: string, input: unknown): Promise<ClientProfile> {
    const parsed = updateClientProfileInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const client = await this.repository.updateProfile(clientId, parsed.data);

    if (!client) {
      throw new AppError({
        status: 404,
        code: 'CLIENT_NOT_FOUND',
        message: 'Client not found.',
      });
    }

    return toClientProfile(client);
  }

  async listClients(): Promise<ClientProfile[]> {
    const rows = await this.repository.list();
    return rows.map(toClientProfile);
  }
}
