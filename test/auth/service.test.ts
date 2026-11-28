import { describe, expect, it, vi } from 'vitest';
import { generateApiKey, hashSecret, parseApiKey } from '../../src/modules/auth/internal/keys.js';
import { AuthService, type ClientStatus } from '../../src/modules/auth/internal/service.js';
import { API_SCOPES, type ApiScope } from '../../src/platform/auth-context.js';
import { FakeApiKeysRepository } from '../support/fake-api-keys-repository.js';

const PEPPER = 'test-pepper-with-at-least-32-characters';
const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-01-01T00:00:00.000Z');

interface BuildOptions {
  status?: ClientStatus | null;
  now?: () => Date;
  onError?: (error: unknown, context: string) => void;
}

function build(options: BuildOptions = {}) {
  const repository = new FakeApiKeysRepository();
  const service = new AuthService({
    repository,
    pepper: PEPPER,
    pepperVersion: 1,
    getClientStatus: async () => (options.status === undefined ? 'ACTIVE' : options.status),
    now: options.now ?? (() => NOW),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  });

  return { repository, service };
}

describe('AuthService', () => {
  it('issues a key and validates it back to the owning client', async () => {
    const { repository, service } = build();

    const created = await service.createApiKey({ clientId: CLIENT_ID, scopes: ['client:read'] });

    expect(created.key).toMatch(/^otpaas_live_/);
    expect(created.scopes).toEqual(['client:read']);

    const client = await service.validate(created.key);

    expect(client).toEqual({
      clientId: CLIENT_ID,
      apiKeyId: created.id,
      scopes: ['client:read'],
    });

    // Only the keyed hash is stored; the secret never reaches the database.
    const row = repository.rows.get(created.id);
    const parsed = parseApiKey(created.key);

    expect(row?.keyHash).toBe(hashSecret(PEPPER, parsed?.secret ?? ''));
    expect(row?.keyHash).not.toContain(parsed?.secret ?? '');
  });

  it('grants every scope by default', async () => {
    const { service } = build();

    const created = await service.createApiKey({ clientId: CLIENT_ID });

    expect(created.scopes).toEqual([...API_SCOPES]);
  });

  it('rejects an unrecognized scope', async () => {
    const { repository, service } = build();

    await expect(
      service.createApiKey({ clientId: CLIENT_ID, scopes: ['root' as ApiScope] }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(repository.rows.size).toBe(0);
  });

  it.each([
    ['malformed', 'not-an-api-key'],
    ['unknown', generateApiKey().key],
    ['wrong secret', `otpaas_live_${generateApiKey().publicIdentifier}_${'a'.repeat(64)}`],
  ])('rejects a %s key with a generic 401', async (_label, raw) => {
    const { service } = build();

    await expect(service.validate(raw)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a revoked key', async () => {
    const { service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    const revoked = await service.revokeApiKey(created.id, CLIENT_ID);

    expect(revoked?.revokedAt).toBe(NOW.toISOString());
    await expect(service.validate(created.key)).rejects.toMatchObject({ status: 401 });
  });

  it('treats an already-revoked key as unknown', async () => {
    const { service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    await service.revokeApiKey(created.id, CLIENT_ID);

    expect(await service.revokeApiKey(created.id, CLIENT_ID)).toBeNull();
  });

  it('refuses to revoke another tenant’s key', async () => {
    const { service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    expect(
      await service.revokeApiKey(created.id, '20000000-0000-4000-8000-000000000002'),
    ).toBeNull();
    expect((await service.listApiKeys(CLIENT_ID))[0]?.revokedAt).toBeNull();
  });

  it('rejects an expired key', async () => {
    const { service } = build();
    const created = await service.createApiKey({
      clientId: CLIENT_ID,
      expiresAt: new Date('2025-12-31T23:59:59.000Z'),
    });

    await expect(service.validate(created.key)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a key minted under a different pepper version', async () => {
    const { repository, service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    const row = repository.rows.get(created.id);
    if (row) {
      row.pepperVersion = 2;
    }

    await expect(service.validate(created.key)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a key whose environment does not match its record', async () => {
    const { repository, service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID, environment: 'test' });

    const row = repository.rows.get(created.id);
    if (row) {
      row.environment = 'live';
    }

    await expect(service.validate(created.key)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a key for a suspended client with 403', async () => {
    const { service } = build({ status: 'SUSPENDED' });
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    await expect(service.validate(created.key)).rejects.toMatchObject({
      status: 403,
      code: 'CLIENT_SUSPENDED',
    });
  });

  it('rejects a key whose client no longer exists', async () => {
    const { service } = build({ status: null });
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    await expect(service.validate(created.key)).rejects.toMatchObject({ status: 401 });
  });

  it('writes last_used_at at most once per staleness window', async () => {
    const { repository, service } = build();
    const created = await service.createApiKey({ clientId: CLIENT_ID });

    await service.validate(created.key);
    await service.validate(created.key);

    expect(repository.touchCalls).toBe(1);
  });

  it('does not fail authentication when the telemetry write fails', async () => {
    const onError = vi.fn();
    const { repository, service } = build({ onError });
    const created = await service.createApiKey({ clientId: CLIENT_ID });
    repository.failTouch = true;

    const client = await service.validate(created.key);

    expect(client.clientId).toBe(CLIENT_ID);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'touch last_used_at');
  });

  it('lists keys without exposing hashes or plaintext', async () => {
    const { service } = build();
    await service.createApiKey({ clientId: CLIENT_ID, label: 'ci' });

    const keys = await service.listApiKeys(CLIENT_ID);

    expect(keys).toHaveLength(1);
    expect(keys[0]?.label).toBe('ci');
    expect(JSON.stringify(keys)).not.toContain('keyHash');
    expect(keys[0]).not.toHaveProperty('key');
  });
});
