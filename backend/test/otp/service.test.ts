import { describe, expect, it } from 'vitest';
import type { GenerateOtpInput } from '../../src/modules/otp/internal/schema.js';
import { type OtpLimits, OtpService } from '../../src/modules/otp/internal/service.js';
import type { UsageEvent } from '../../src/platform/usage.js';
import { FakeChallengeStore, FakeOtpRepository } from '../support/fake-otp.js';

const HMAC_SECRET = 'test-otp-hmac-secret-at-least-32-chars';
const ENCRYPTION_KEY = 'ab'.repeat(32);
const CLIENT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_CLIENT_ID = '00000000-0000-4000-8000-000000000002';
const NOW = new Date('2026-01-01T00:00:00.000Z');
const CONTEXT = { clientId: CLIENT_ID, ip: '127.0.0.1' };

const LIMITS: OtpLimits = {
  ttlSeconds: 300,
  maxAttempts: 5,
  resendCooldownSeconds: 30,
  maxResends: 3,
  clientPerMinute: 60,
  emailPerHour: 5,
  ipPerMinute: 30,
  idempotencyTtlSeconds: 86_400,
};

function build(overrides: Partial<OtpLimits> = {}, clock: () => Date = () => NOW) {
  const store = new FakeChallengeStore(clock);
  const repository = new FakeOtpRepository(clock);
  const usage: UsageEvent[] = [];
  const service = new OtpService({
    repository,
    store,
    hmacSecret: HMAC_SECRET,
    hmacSecretVersion: 1,
    encryptionKey: ENCRYPTION_KEY,
    limits: { ...LIMITS, ...overrides },
    recordUsage: async (event) => {
      usage.push(event);
    },
    now: clock,
  });

  return { service, store, repository, clock, usage };
}

async function currentCode(service: OtpService): Promise<string> {
  const [delivery] = await service.previewPendingDeliveries(1);

  if (!delivery) {
    throw new Error('expected a pending delivery');
  }

  return delivery.payload.code;
}

function wrongCode(code: string): string {
  return code === '000000' ? '111111' : '000000';
}

describe('OtpService.generate', () => {
  it('creates a verification, a challenge, and an encrypted outbox row', async () => {
    const { service, repository, store } = build();

    const view = await service.generate(
      { email: '  User@Example.TEST ', metadata: { orderId: '42' } },
      CONTEXT,
    );

    expect(view.status).toBe('PENDING');
    expect(view.maxAttempts).toBe(5);
    expect(view.expiresAt).toBe(new Date(NOW.getTime() + 300_000).toISOString());

    const row = repository.verifications.get(view.id);
    expect(row?.email).toBe('User@Example.TEST');
    expect(row?.emailNormalized).toBe('user@example.test');
    expect(row?.metadata).toEqual({ orderId: '42' });

    expect(store.challenges.has(view.id)).toBe(true);

    const outbox = repository.outbox[0];
    expect(outbox?.status).toBe('PENDING');
    expect(outbox?.payloadEncrypted.startsWith('v1.')).toBe(true);

    const code = await currentCode(service);
    expect(code).toMatch(/^\d{6}$/);
    expect(outbox?.payloadEncrypted).not.toContain(code);

    const [delivery] = await service.previewPendingDeliveries();
    expect(delivery?.payload).toMatchObject({
      verificationId: view.id,
      clientId: CLIENT_ID,
      to: 'User@Example.TEST',
      metadata: { orderId: '42' },
    });
  });

  it.each<[string, unknown]>([
    ['missing email', {}],
    ['malformed email', { email: 'not-an-email' }],
    ['non-string metadata', { email: 'a@b.test', metadata: { count: 1 } }],
  ])('rejects %s with 400', async (_label, input) => {
    const { service } = build();

    await expect(service.generate(input as GenerateOtpInput, CONTEXT)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it('rejects an email once the per-email window is exhausted', async () => {
    const { service } = build({ emailPerHour: 1 });

    await service.generate({ email: 'user@example.test' }, CONTEXT);

    try {
      await service.generate({ email: 'USER@example.test' }, CONTEXT);
      expect.unreachable('the second generate should have thrown');
    } catch (error) {
      const appError = error as { status: number; code: string; headers?: Record<string, string> };
      expect(appError.status).toBe(429);
      expect(appError.code).toBe('RATE_LIMITED');
      expect(appError.headers?.['retry-after']).toMatch(/^\d+$/);
    }
  });
});

describe('OtpService.resend', () => {
  it('rotates the code, resets attempts, and supersedes the old email', async () => {
    const { service, repository, store } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const firstCode = await currentCode(service);
    const firstHash = store.challenges.get(created.id)?.hash;

    const resent = await service.resend({ verificationId: created.id }, CONTEXT);
    const secondCode = await currentCode(service);

    expect(resent.id).toBe(created.id);
    expect(resent.resendCount).toBe(1);
    expect(resent.attempts).toBe(0);
    expect(secondCode).not.toBe(firstCode);
    expect(store.challenges.get(created.id)?.hash).not.toBe(firstHash);

    const pending = repository.outbox.filter((row) => row.status === 'PENDING');
    expect(pending).toHaveLength(1);
  });

  it('enforces the resend cooldown', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await service.resend({ verificationId: created.id }, CONTEXT);

    await expect(service.resend({ verificationId: created.id }, CONTEXT)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
  });

  it('enforces the resend limit', async () => {
    const { service } = build({ maxResends: 1, resendCooldownSeconds: 0 });
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await service.resend({ verificationId: created.id }, CONTEXT);

    await expect(service.resend({ verificationId: created.id }, CONTEXT)).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
  });

  it('returns 404 for another tenant and for unknown ids', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await expect(
      service.resend({ verificationId: created.id }, { clientId: OTHER_CLIENT_ID }),
    ).rejects.toMatchObject({ status: 404 });

    await expect(
      service.resend({ verificationId: '00000000-0000-4000-8000-0000000000ff' }, CONTEXT),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('returns 409 for a non-pending verification', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    await service.verify({ verificationId: created.id, code }, CONTEXT);

    await expect(service.resend({ verificationId: created.id }, CONTEXT)).rejects.toMatchObject({
      status: 409,
      code: 'VERIFICATION_NOT_ACTIVE',
    });
  });

  it('returns 410 once the verification has expired', async () => {
    let current = NOW;
    const { service } = build({}, () => current);
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    current = new Date(NOW.getTime() + 301_000);

    await expect(service.resend({ verificationId: created.id }, CONTEXT)).rejects.toMatchObject({
      status: 410,
      code: 'VERIFICATION_EXPIRED',
    });
  });
});

describe('OtpService.verify', () => {
  it('accepts the right code, marks the row verified, and cancels delivery', async () => {
    const { service, repository } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    const result = await service.verify({ verificationId: created.id, code }, CONTEXT);

    expect(result.status).toBe('VERIFIED');
    expect(result.attempts).toBe(1);
    expect(result.attemptsRemaining).toBe(4);
    expect(result.verifiedAt).toBe(NOW.toISOString());
    expect(repository.verifications.get(created.id)?.status).toBe('VERIFIED');
    expect(repository.outbox.some((row) => row.status === 'PENDING')).toBe(false);
  });

  it('is idempotent after a successful verification', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    await service.verify({ verificationId: created.id, code }, CONTEXT);
    const second = await service.verify({ verificationId: created.id, code }, CONTEXT);

    expect(second.status).toBe('VERIFIED');
    expect(second.attemptsRemaining).toBe(0);
  });

  it('rejects a wrong code and records the attempt', async () => {
    const { service, repository } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    try {
      await service.verify({ verificationId: created.id, code: wrongCode(code) }, CONTEXT);
      expect.unreachable('the wrong code should have thrown');
    } catch (error) {
      expect(error).toMatchObject({ status: 401, code: 'INVALID_CODE' });
      expect((error as { message: string }).message).toContain('4 attempts remaining');
    }

    expect(repository.verifications.get(created.id)?.attempts).toBe(1);
  });

  it('invalidates the verification once attempts are exhausted', async () => {
    const { service, repository } = build({ maxAttempts: 2 });
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    await expect(
      service.verify({ verificationId: created.id, code: wrongCode(code) }, CONTEXT),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CODE' });

    await expect(
      service.verify({ verificationId: created.id, code: wrongCode(code) }, CONTEXT),
    ).rejects.toMatchObject({ status: 429, code: 'TOO_MANY_ATTEMPTS' });

    const row = repository.verifications.get(created.id);
    expect(row?.status).toBe('INVALIDATED');
    expect(row?.attempts).toBe(2);
  });

  it('rejects a code for an expired verification', async () => {
    let current = NOW;
    const { service } = build({}, () => current);
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    current = new Date(NOW.getTime() + 301_000);

    await expect(
      service.verify({ verificationId: created.id, code }, CONTEXT),
    ).rejects.toMatchObject({ status: 410, code: 'VERIFICATION_EXPIRED' });
  });

  it('rejects a code for another tenant as not found', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    await expect(
      service.verify({ verificationId: created.id, code }, { clientId: OTHER_CLIENT_ID }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('invalidates a challenge minted under an older HMAC secret version', async () => {
    const { service, repository, store } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    const rotated = new OtpService({
      repository,
      store,
      hmacSecret: `${HMAC_SECRET}-rotated`,
      hmacSecretVersion: 2,
      encryptionKey: ENCRYPTION_KEY,
      limits: LIMITS,
      now: () => NOW,
    });

    await expect(
      rotated.verify({ verificationId: created.id, code }, CONTEXT),
    ).rejects.toMatchObject({ status: 409, code: 'VERIFICATION_NOT_ACTIVE' });

    expect(repository.verifications.get(created.id)?.status).toBe('INVALIDATED');
  });

  it.each([
    ['a malformed id', { verificationId: 'nope', code: '123456' }],
    ['a malformed code', { verificationId: '00000000-0000-4000-8000-0000000000ff', code: 'abc' }],
  ])('rejects %s with 400', async (_label, input) => {
    const { service } = build();

    await expect(service.verify(input, CONTEXT)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('OtpService idempotency', () => {
  const keyed = { ...CONTEXT, idempotencyKey: 'order-42-attempt-1' };

  it('replays the original response without creating a second verification', async () => {
    const { service, repository, usage } = build();

    const first = await service.generate({ email: 'user@example.test' }, keyed);
    const second = await service.generate({ email: 'user@example.test' }, keyed);

    expect(second).toEqual(first);
    expect(repository.verifications.size).toBe(1);
    expect(repository.outbox).toHaveLength(1);
    expect(usage).toHaveLength(1);
  });

  it('treats a reordered but equivalent body as the same request', async () => {
    const { service, repository } = build();

    const first = await service.generate(
      { email: 'user@example.test', metadata: { a: '1', b: '2' } },
      keyed,
    );
    const second = await service.generate(
      { metadata: { b: '2', a: '1' }, email: 'user@example.test' },
      keyed,
    );

    expect(second).toEqual(first);
    expect(repository.verifications.size).toBe(1);
  });

  it('rejects the same key with a different body as a conflict', async () => {
    const { service } = build();

    await service.generate({ email: 'one@example.test' }, keyed);

    await expect(service.generate({ email: 'two@example.test' }, keyed)).rejects.toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('rejects a concurrent request while the first is still in flight', async () => {
    const { service, repository } = build();

    const results = await Promise.allSettled([
      service.generate({ email: 'user@example.test' }, keyed),
      service.generate({ email: 'user@example.test' }, keyed),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      reason: { status: 409, code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS' },
    });
    expect(repository.verifications.size).toBe(1);
    expect([...repository.idempotency.values()].every((row) => row.response !== null)).toBe(true);
  });

  it('releases the key when the operation fails, so a retry is not stuck', async () => {
    const { service, repository } = build();
    const missing = { verificationId: '00000000-0000-4000-8000-0000000000ff' };

    await expect(service.resend(missing, keyed)).rejects.toMatchObject({ status: 404 });

    expect(repository.idempotency.size).toBe(0);

    await expect(service.resend(missing, keyed)).rejects.toMatchObject({
      status: 404,
      code: 'VERIFICATION_NOT_FOUND',
    });
  });

  it('reuses the key after the replay window expires', async () => {
    let current = NOW;
    const { service, repository } = build({}, () => current);

    await service.generate({ email: 'one@example.test' }, keyed);

    current = new Date(NOW.getTime() + LIMITS.idempotencyTtlSeconds * 1000 + 1);

    const second = await service.generate({ email: 'two@example.test' }, keyed);

    expect(second.id).not.toBe(undefined);
    expect(repository.verifications.size).toBe(2);
  });

  it('scopes keys per client', async () => {
    const { service, repository } = build();

    await service.generate({ email: 'user@example.test' }, keyed);
    await service.generate({ email: 'user@example.test' }, { ...keyed, clientId: OTHER_CLIENT_ID });

    expect(repository.verifications.size).toBe(2);
  });

  it('does not touch idempotency storage when no key is supplied', async () => {
    const { service, repository } = build();

    await service.generate({ email: 'user@example.test' }, CONTEXT);

    expect(repository.idempotency.size).toBe(0);
  });
});

describe('OtpService usage events', () => {
  it('records generated, resent, and verified events once each', async () => {
    const { service, usage } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await service.resend({ verificationId: created.id }, CONTEXT);

    const code = await currentCode(service);
    await service.verify({ verificationId: created.id, code }, CONTEXT);
    // Idempotent retry must not count as a second verification.
    await service.verify({ verificationId: created.id, code }, CONTEXT);

    expect(usage.map((event) => event.type)).toEqual([
      'otp.generated',
      'otp.resent',
      'otp.verified',
    ]);
    expect(usage.every((event) => event.clientId === CLIENT_ID)).toBe(true);
    expect(usage.every((event) => event.verificationId === created.id)).toBe(true);
  });

  it('does not record a failed verification', async () => {
    const { service, usage } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);
    const code = await currentCode(service);

    await expect(
      service.verify({ verificationId: created.id, code: wrongCode(code) }, CONTEXT),
    ).rejects.toMatchObject({ status: 401 });

    expect(usage.map((event) => event.type)).toEqual(['otp.generated']);
  });
});

describe('OtpService.getStatus', () => {
  it('returns the stored verification', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await expect(service.getStatus(created.id, CLIENT_ID)).resolves.toMatchObject({
      id: created.id,
      status: 'PENDING',
    });
  });

  it('reports a lapsed challenge as expired without writing', async () => {
    let current = NOW;
    const { service, repository } = build({}, () => current);
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    current = new Date(NOW.getTime() + 301_000);

    const view = await service.getStatus(created.id, CLIENT_ID);

    expect(view.status).toBe('EXPIRED');
    expect(repository.verifications.get(created.id)?.status).toBe('PENDING');
  });

  it('returns 404 for an invalid id, an unknown id, or another tenant', async () => {
    const { service } = build();
    const created = await service.generate({ email: 'user@example.test' }, CONTEXT);

    await expect(service.getStatus('not-a-uuid', CLIENT_ID)).rejects.toMatchObject({ status: 404 });
    await expect(
      service.getStatus('00000000-0000-4000-8000-0000000000ff', CLIENT_ID),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.getStatus(created.id, OTHER_CLIENT_ID)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('OtpService.list', () => {
  it('pages newest first and includes the recipient', async () => {
    let current = NOW;
    const { service } = build({}, () => current);

    const first = await service.generate({ email: 'first@example.test' }, CONTEXT);
    current = new Date(NOW.getTime() + 1_000);
    const second = await service.generate({ email: 'second@example.test' }, CONTEXT);
    current = new Date(NOW.getTime() + 2_000);
    const third = await service.generate({ email: 'third@example.test' }, CONTEXT);

    const page = await service.list(CLIENT_ID, { limit: '2' });

    expect(page.items.map((item) => item.id)).toEqual([third.id, second.id]);
    expect(page.items[0]?.email).toBe('third@example.test');
    expect(page.nextCursor).not.toBeNull();

    const next = await service.list(CLIENT_ID, { limit: '2', cursor: page.nextCursor ?? '' });

    expect(next.items.map((item) => item.id)).toEqual([first.id]);
    expect(next.nextCursor).toBeNull();
  });

  it('filters by the stored verification status', async () => {
    let current = NOW;
    const { service, repository } = build({}, () => current);

    await service.generate({ email: 'pending@example.test' }, CONTEXT);
    current = new Date(NOW.getTime() + 1_000);
    const verified = await service.generate({ email: 'verified@example.test' }, CONTEXT);

    const row = repository.verifications.get(verified.id);
    if (row) {
      row.status = 'VERIFIED';
    }

    const page = await service.list(CLIENT_ID, { status: 'VERIFIED' });

    expect(page.items.map((item) => item.id)).toEqual([verified.id]);
    expect(page.items[0]?.status).toBe('VERIFIED');
  });

  it('never returns another tenant’s verifications', async () => {
    const { service } = build();

    await service.generate({ email: 'user@example.test' }, CONTEXT);

    const page = await service.list(OTHER_CLIENT_ID, {});

    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it.each([
    ['a malformed cursor', { cursor: 'not-a-cursor' }],
    ['an unknown status', { status: 'BOGUS' }],
    ['a zero limit', { limit: '0' }],
    ['a limit above the maximum', { limit: '101' }],
  ])('rejects %s with 400', async (_label, query) => {
    const { service } = build();

    await expect(service.list(CLIENT_ID, query)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
