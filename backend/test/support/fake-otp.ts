import { randomUUID } from 'node:crypto';
import type {
  ClaimIdempotencyInput,
  CreateVerificationRecord,
  IdempotencyClaim,
  OtpRepository,
  ResendOutcome,
  RotateForResendRecord,
  VerificationListQuery,
} from '../../src/modules/otp/internal/repository.js';
import type { OutboxRow, VerificationRow } from '../../src/modules/otp/internal/schema.js';
import type {
  ChallengeStore,
  CreateChallengeInput,
  VerifyOutcome,
} from '../../src/modules/otp/internal/store.js';
import type { OutboxBacklog } from '../../src/platform/ops.js';

interface StoredIdempotency {
  clientId: string;
  key: string;
  requestHash: string;
  response: Record<string, unknown> | null;
  createdAt: Date;
  expiresAt: Date;
}

interface StoredChallenge {
  hash: string;
  maxAttempts: number;
  hmacVersion: number;
  attempts: number;
  expiresAt: number;
}

export class FakeChallengeStore implements ChallengeStore {
  readonly challenges = new Map<string, StoredChallenge>();
  readonly cooldowns = new Map<string, number>();
  readonly counters = new Map<string, number>();

  constructor(private readonly clock: () => Date) {}

  async create(input: CreateChallengeInput): Promise<void> {
    this.challenges.set(input.id, {
      hash: input.hash,
      maxAttempts: input.maxAttempts,
      hmacVersion: input.hmacVersion,
      attempts: 0,
      expiresAt: this.clock().getTime() + input.ttlSeconds * 1000,
    });
  }

  async rotate(input: CreateChallengeInput): Promise<void> {
    await this.create(input);
  }

  async verifyAndConsume(id: string, hash: string, hmacVersion: number): Promise<VerifyOutcome> {
    const challenge = this.challenges.get(id);

    if (!challenge || challenge.expiresAt <= this.clock().getTime()) {
      this.challenges.delete(id);
      return { kind: 'NOT_FOUND' };
    }

    if (challenge.hmacVersion !== hmacVersion) {
      this.challenges.delete(id);
      return { kind: 'STALE' };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      this.challenges.delete(id);
      return { kind: 'EXHAUSTED', attempts: challenge.attempts, remaining: 0 };
    }

    if (challenge.hash === hash) {
      this.challenges.delete(id);
      return {
        kind: 'MATCH',
        attempts: challenge.attempts + 1,
        remaining: challenge.maxAttempts - challenge.attempts - 1,
      };
    }

    challenge.attempts += 1;
    const remaining = challenge.maxAttempts - challenge.attempts;

    if (remaining <= 0) {
      this.challenges.delete(id);
      return { kind: 'EXHAUSTED', attempts: challenge.attempts, remaining: 0 };
    }

    return { kind: 'MISMATCH', attempts: challenge.attempts, remaining };
  }

  async remove(id: string): Promise<void> {
    this.challenges.delete(id);
  }

  async acquireCooldown(id: string, seconds: number): Promise<boolean> {
    if (seconds <= 0) {
      return true;
    }

    const now = this.clock().getTime();
    const until = this.cooldowns.get(id);

    if (until !== undefined && until > now) {
      return false;
    }

    this.cooldowns.set(id, now + seconds * 1000);
    return true;
  }

  async incrementRateLimit(key: string): Promise<number> {
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }
}

function pendingOutbox(verificationId: string, payloadEncrypted: string, now: Date): OutboxRow {
  return {
    id: randomUUID(),
    verificationId,
    eventType: 'otp.send',
    payloadEncrypted,
    status: 'PENDING',
    attempts: 0,
    availableAt: now,
    claimedAt: null,
    claimedBy: null,
    sentAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

export class FakeOtpRepository implements OtpRepository {
  readonly verifications = new Map<string, VerificationRow>();
  readonly outbox: OutboxRow[] = [];
  readonly idempotency = new Map<string, StoredIdempotency>();

  constructor(private readonly clock: () => Date) {}

  async createWithOutbox(input: CreateVerificationRecord): Promise<VerificationRow> {
    const now = this.clock();
    const row: VerificationRow = {
      id: input.id,
      clientId: input.clientId,
      email: input.email,
      emailNormalized: input.emailNormalized,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: input.maxAttempts,
      resendCount: 0,
      hmacVersion: input.hmacVersion,
      metadata: input.metadata,
      expiresAt: input.expiresAt,
      verifiedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.verifications.set(row.id, row);
    this.outbox.push(pendingOutbox(row.id, input.outboxPayloadEncrypted, now));

    return row;
  }

  async findById(id: string, clientId: string): Promise<VerificationRow | null> {
    const row = this.verifications.get(id);
    return row && row.clientId === clientId ? row : null;
  }

  async listByClient(clientId: string, query: VerificationListQuery): Promise<VerificationRow[]> {
    return [...this.verifications.values()]
      .filter((row) => row.clientId === clientId)
      .filter((row) => query.status === undefined || row.status === query.status)
      .filter((row) => {
        if (query.before === undefined) {
          return true;
        }

        const before = query.before;

        if (row.createdAt.getTime() !== before.createdAt.getTime()) {
          return row.createdAt.getTime() < before.createdAt.getTime();
        }

        return row.id < before.id;
      })
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, query.limit);
  }

  async recordAttempt(id: string, clientId: string, attempts: number, now: Date): Promise<void> {
    const row = this.verifications.get(id);

    if (row && row.clientId === clientId && row.status === 'PENDING') {
      row.attempts = attempts;
      row.updatedAt = now;
    }
  }

  async markVerified(
    id: string,
    clientId: string,
    attempts: number,
    now: Date,
  ): Promise<VerificationRow | null> {
    const row = this.verifications.get(id);

    if (!row || row.clientId !== clientId || row.status !== 'PENDING') {
      return null;
    }

    row.status = 'VERIFIED';
    row.attempts = attempts;
    row.verifiedAt = now;
    row.updatedAt = now;
    this.supersede(id, now);

    return row;
  }

  async setStatus(
    id: string,
    clientId: string,
    status: 'EXPIRED' | 'INVALIDATED',
    now: Date,
    attempts?: number,
  ): Promise<void> {
    const row = this.verifications.get(id);

    if (row && row.clientId === clientId && row.status === 'PENDING') {
      row.status = status;
      row.updatedAt = now;

      if (attempts !== undefined) {
        row.attempts = attempts;
      }
    }
  }

  async rotateForResend(input: RotateForResendRecord): Promise<ResendOutcome> {
    const row = this.verifications.get(input.id);

    if (!row || row.clientId !== input.clientId) {
      return { kind: 'not_found' };
    }

    if (row.status !== 'PENDING') {
      return { kind: 'not_active', status: row.status };
    }

    if (row.expiresAt.getTime() <= input.now.getTime()) {
      return { kind: 'expired' };
    }

    if (row.resendCount >= input.maxResends) {
      return { kind: 'max_resends' };
    }

    row.resendCount += 1;
    row.attempts = 0;
    row.expiresAt = input.expiresAt;
    row.updatedAt = input.now;

    this.supersede(input.id, input.now);
    this.outbox.push(pendingOutbox(input.id, input.outboxPayloadEncrypted, input.now));

    return { kind: 'ok', verification: row };
  }

  async listPendingOutbox(limit: number): Promise<OutboxRow[]> {
    return this.outbox.filter((row) => row.status === 'PENDING').slice(0, limit);
  }

  async claimOutbox(
    workerId: string,
    limit: number,
    now: Date,
    leaseSeconds: number,
  ): Promise<OutboxRow[]> {
    const leaseCutoff = now.getTime() - leaseSeconds * 1000;
    const rows = this.outbox
      .filter(
        (row) =>
          (row.status === 'PENDING' && row.availableAt.getTime() <= now.getTime()) ||
          (row.status === 'CLAIMED' &&
            row.claimedAt !== null &&
            row.claimedAt.getTime() < leaseCutoff),
      )
      .slice(0, limit);

    for (const row of rows) {
      row.status = 'CLAIMED';
      row.claimedAt = now;
      row.claimedBy = workerId;
      row.attempts += 1;
      row.updatedAt = now;
    }

    return rows;
  }

  async markOutboxSent(id: string, now: Date): Promise<boolean> {
    const row = this.outbox.find((candidate) => candidate.id === id);

    if (row?.status !== 'CLAIMED') {
      return false;
    }

    row.status = 'SENT';
    row.sentAt = now;
    row.updatedAt = now;
    return true;
  }

  async releaseOutbox(
    id: string,
    error: string,
    availableAt: Date,
    now: Date,
    maxAttempts: number,
  ): Promise<void> {
    const row = this.outbox.find((candidate) => candidate.id === id);

    if (row?.status !== 'CLAIMED') {
      return;
    }

    row.status = row.attempts >= maxAttempts ? 'DEAD' : 'PENDING';
    row.lastError = error;
    row.availableAt = availableAt;
    row.claimedAt = null;
    row.claimedBy = null;
    row.updatedAt = now;
  }

  async markOutboxDead(id: string, error: string, now: Date): Promise<void> {
    const row = this.outbox.find((candidate) => candidate.id === id);

    if (!row || (row.status !== 'PENDING' && row.status !== 'CLAIMED')) {
      return;
    }

    row.status = 'DEAD';
    row.lastError = error;
    row.updatedAt = now;
  }

  async claimIdempotency(input: ClaimIdempotencyInput): Promise<IdempotencyClaim> {
    const mapKey = `${input.clientId}:${input.key}`;
    const existing = this.idempotency.get(mapKey);

    if (existing && existing.expiresAt.getTime() <= input.now.getTime()) {
      existing.requestHash = input.requestHash;
      existing.response = null;
      existing.createdAt = input.now;
      existing.expiresAt = input.expiresAt;
      return { kind: 'acquired' };
    }

    if (!existing) {
      this.idempotency.set(mapKey, {
        clientId: input.clientId,
        key: input.key,
        requestHash: input.requestHash,
        response: null,
        createdAt: input.now,
        expiresAt: input.expiresAt,
      });
      return { kind: 'acquired' };
    }

    if (existing.requestHash !== input.requestHash) {
      return { kind: 'reused' };
    }

    return existing.response === null
      ? { kind: 'in_progress' }
      : { kind: 'replay', response: existing.response };
  }

  async completeIdempotency(
    clientId: string,
    key: string,
    requestHash: string,
    response: Record<string, unknown>,
  ): Promise<void> {
    const existing = this.idempotency.get(`${clientId}:${key}`);

    if (existing && existing.requestHash === requestHash && existing.response === null) {
      existing.response = response;
    }
  }

  async releaseIdempotency(clientId: string, key: string, requestHash: string): Promise<void> {
    const mapKey = `${clientId}:${key}`;
    const existing = this.idempotency.get(mapKey);

    if (existing && existing.requestHash === requestHash && existing.response === null) {
      this.idempotency.delete(mapKey);
    }
  }

  async purgeExpiredIdempotency(cutoff: Date, limit: number): Promise<number> {
    const expired = [...this.idempotency.entries()]
      .filter(([, row]) => row.expiresAt < cutoff)
      .slice(0, limit);

    for (const [mapKey] of expired) {
      this.idempotency.delete(mapKey);
    }

    return expired.length;
  }

  async backlog(): Promise<OutboxBacklog> {
    const pending = this.outbox.filter((row) => row.status === 'PENDING');
    const oldest = pending.reduce<OutboxRow | null>(
      (earliest, row) =>
        earliest === null || row.availableAt.getTime() < earliest.availableAt.getTime()
          ? row
          : earliest,
      null,
    );

    return {
      pending: pending.length,
      claimed: this.outbox.filter((row) => row.status === 'CLAIMED').length,
      dead: this.outbox.filter((row) => row.status === 'DEAD').length,
      oldestPendingAt: oldest?.availableAt ?? null,
    };
  }

  async purgeBefore(cutoff: Date, limit: number): Promise<number> {
    const ids = [...this.verifications.values()]
      .filter((row) => row.createdAt < cutoff && row.status !== 'PENDING')
      .slice(0, limit)
      .map((row) => row.id);

    for (const id of ids) {
      this.verifications.delete(id);
    }

    for (let index = this.outbox.length - 1; index >= 0; index -= 1) {
      if (ids.includes(this.outbox[index]?.verificationId ?? '')) {
        this.outbox.splice(index, 1);
      }
    }

    return ids.length;
  }

  private supersede(verificationId: string, now: Date): void {
    for (const row of this.outbox) {
      if (
        row.verificationId === verificationId &&
        (row.status === 'PENDING' || row.status === 'CLAIMED')
      ) {
        row.status = 'SUPERSEDED';
        row.updatedAt = now;
      }
    }
  }
}
