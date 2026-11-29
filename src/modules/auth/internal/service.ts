import {
  API_SCOPES,
  type ApiScope,
  type AuthenticatedClient,
  isApiScope,
} from '../../../platform/auth-context.js';
import { AppError } from '../../../platform/errors.js';
import {
  type ApiKeyEnvironment,
  dummyCompare,
  generateApiKey,
  hashSecret,
  parseApiKey,
  secretsMatch,
} from './keys.js';
import type { ApiKeysRepository } from './repository.js';
import type { ApiKeyRow } from './schema.js';

/** Mirrors the clients module's status, but auth must not depend on its tables. */
export type ClientStatus = 'ACTIVE' | 'SUSPENDED';

export interface AuthServiceOptions {
  repository: ApiKeysRepository;
  pepper: string;
  pepperVersion: number;
  /**
   * Resolves the owning tenant's status. Returns `null` when the client no
   * longer exists. Supplied by the composition root so auth never reads the
   * clients schema directly.
   */
  getClientStatus?: (clientId: string) => Promise<ClientStatus | null>;
  onError?: (error: unknown, context: string) => void;
  now?: () => Date;
}

export interface CreateApiKeyInput {
  clientId: string;
  projectId?: string | null;
  label?: string | null;
  scopes?: readonly ApiScope[];
  environment?: ApiKeyEnvironment;
  expiresAt?: Date | null;
}

/** Returned once, at creation. `key` is the only time the secret is visible. */
export interface CreatedApiKey extends ApiKeySummary {
  key: string;
}

/** Safe projection of a stored key. Never includes `keyHash`. */
export interface ApiKeySummary {
  id: string;
  projectId: string | null;
  publicIdentifier: string;
  environment: ApiKeyEnvironment;
  label: string | null;
  scopes: ApiScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/**
 * A request re-reads the key row anyway, so only write `last_used_at` when the
 * stored value is meaningfully stale. Prevents one write per authenticated
 * request on a hot key.
 */
const LAST_USED_REFRESH_MS = 60_000;

function unauthorized(): AppError {
  // Deliberately identical for missing, malformed, unknown, revoked, expired,
  // and mismatched keys. The client learns only that the key is unusable.
  return new AppError({
    status: 401,
    code: 'UNAUTHORIZED',
    message: 'A valid API key is required.',
  });
}

function suspended(): AppError {
  return new AppError({
    status: 403,
    code: 'CLIENT_SUSPENDED',
    message: 'This client account is suspended.',
  });
}

function toSummary(row: ApiKeyRow): ApiKeySummary {
  return {
    id: row.id,
    projectId: row.projectId,
    publicIdentifier: row.publicIdentifier,
    environment: row.environment,
    label: row.label,
    scopes: row.scopes.filter(isApiScope),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class AuthService {
  private readonly repository: ApiKeysRepository;
  private readonly pepper: string;
  private readonly pepperVersion: number;
  private readonly getClientStatus: (clientId: string) => Promise<ClientStatus | null>;
  private readonly onError: (error: unknown, context: string) => void;
  private readonly now: () => Date;

  constructor(options: AuthServiceOptions) {
    this.repository = options.repository;
    this.pepper = options.pepper;
    this.pepperVersion = options.pepperVersion;
    this.getClientStatus =
      options.getClientStatus ??
      (async () => {
        throw new Error('getClientStatus is not configured; API key validation is unavailable');
      });
    this.onError = options.onError ?? (() => {});
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Turn a raw key into an authenticated client, or throw a 401/403 AppError.
   *
   * Order matters for timing: an unknown public identifier still pays for one
   * HMAC so the response time does not reveal whether the identifier exists.
   */
  async validate(rawKey: string): Promise<AuthenticatedClient> {
    const parsed = parseApiKey(rawKey);

    if (!parsed) {
      dummyCompare(this.pepper);
      throw unauthorized();
    }

    const row = await this.repository.findByPublicIdentifier(parsed.publicIdentifier);

    if (!row) {
      dummyCompare(this.pepper);
      throw unauthorized();
    }

    const now = this.now();

    if (row.revokedAt !== null) {
      throw unauthorized();
    }

    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
      throw unauthorized();
    }

    // A key minted under another pepper cannot be verified with this one.
    if (row.pepperVersion !== this.pepperVersion) {
      throw unauthorized();
    }

    if (row.environment !== parsed.environment) {
      throw unauthorized();
    }

    const expected = hashSecret(this.pepper, parsed.secret);

    if (!secretsMatch(expected, row.keyHash)) {
      throw unauthorized();
    }

    const status = await this.getClientStatus(row.clientId);

    if (status === null) {
      throw unauthorized();
    }

    if (status === 'SUSPENDED') {
      throw suspended();
    }

    await this.touch(row, now);

    return {
      clientId: row.clientId,
      apiKeyId: row.id,
      scopes: row.scopes.filter(isApiScope),
    };
  }

  async createApiKey(input: CreateApiKeyInput): Promise<CreatedApiKey> {
    const scopes = input.scopes ? [...input.scopes] : [...API_SCOPES];

    if (scopes.some((scope) => !isApiScope(scope))) {
      throw new AppError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'One or more scopes are not recognized.',
      });
    }

    const generated = generateApiKey(input.environment ?? 'live');
    const row = await this.repository.create({
      clientId: input.clientId,
      projectId: input.projectId ?? null,
      publicIdentifier: generated.publicIdentifier,
      keyHash: hashSecret(this.pepper, generated.secret),
      pepperVersion: this.pepperVersion,
      environment: generated.environment,
      label: input.label ?? null,
      scopes,
      expiresAt: input.expiresAt ?? null,
    });

    return { ...toSummary(row), key: generated.key };
  }

  async listApiKeys(clientId: string): Promise<ApiKeySummary[]> {
    const rows = await this.repository.listByClient(clientId);
    return rows.map(toSummary);
  }

  /** Returns `null` when the key is unknown, owned by another tenant, or already revoked. */
  async revokeApiKey(id: string, clientId: string): Promise<ApiKeySummary | null> {
    const row = await this.repository.revoke(id, clientId, this.now());
    return row ? toSummary(row) : null;
  }

  private async touch(row: ApiKeyRow, now: Date): Promise<void> {
    if (
      row.lastUsedAt !== null &&
      now.getTime() - row.lastUsedAt.getTime() < LAST_USED_REFRESH_MS
    ) {
      return;
    }

    try {
      await this.repository.touchLastUsedAt(row.id, new Date(now.getTime() - LAST_USED_REFRESH_MS));
    } catch (error) {
      // Telemetry must never fail the request it is describing.
      this.onError(error, 'touch last_used_at');
    }
  }
}
