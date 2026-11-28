import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { normalizeEmail } from '../../../platform/email.js';
import { AppError } from '../../../platform/errors.js';
import {
  DEFAULT_PAGE_SIZE,
  decodeCursor,
  encodeCursor,
  invalidCursor,
  invalidQuery,
  MAX_PAGE_SIZE,
  type PageCursor,
} from '../../../platform/pagination.js';
import type { UsageEventType, UsageRecorder } from '../../../platform/usage.js';
import { generateOtpCode, hashOtpCode } from './code.js';
import { decryptPayload, encryptPayload } from './crypto.js';
import type { OtpRepository } from './repository.js';
import {
  type GenerateOtpInput,
  generateOtpInputSchema,
  type OtpDeliveryPayload,
  type ResendOtpInput,
  resendOtpInputSchema,
  VERIFICATION_STATUSES,
  type VerificationListItem,
  type VerificationRow,
  type VerificationView,
  type VerifyOtpInput,
  verifyOtpInputSchema,
} from './schema.js';
import type { ChallengeStore } from './store.js';

export interface OtpLimits {
  ttlSeconds: number;
  maxAttempts: number;
  resendCooldownSeconds: number;
  maxResends: number;
  clientPerMinute: number;
  emailPerHour: number;
  ipPerMinute: number;
  /** How long an `Idempotency-Key` replay remains valid. */
  idempotencyTtlSeconds: number;
}

export interface OtpServiceOptions {
  repository: OtpRepository;
  store: ChallengeStore;
  hmacSecret: string;
  hmacSecretVersion: number;
  encryptionKey: string;
  limits: OtpLimits;
  recordUsage?: UsageRecorder;
  now?: () => Date;
  onError?: (error: unknown, context: string) => void;
}

export interface RequestContext {
  clientId: string;
  ip?: string;
  /** Optional `Idempotency-Key` header; replays generate/resend safely. */
  idempotencyKey?: string;
}

export const verificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z.string().min(1).optional(),
  status: z.enum(VERIFICATION_STATUSES).optional(),
});

export interface VerificationListPage {
  items: VerificationListItem[];
  nextCursor: string | null;
}

export interface VerifyView extends VerificationView {
  attemptsRemaining: number;
}

/** Debug/worker helper: a decrypted outbox row, never exposed over HTTP. */
export interface PendingDelivery {
  id: string;
  verificationId: string;
  status: string;
  createdAt: string;
  payload: OtpDeliveryPayload;
}

function toView(row: VerificationRow, now: Date): VerificationView {
  const expired = row.status === 'PENDING' && row.expiresAt.getTime() <= now.getTime();

  return {
    id: row.id,
    status: expired ? 'EXPIRED' : row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    resendCount: row.resendCount,
    expiresAt: row.expiresAt.toISOString(),
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function validationError(error: z.ZodError): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Invalid request.',
    errors: error.issues.map((issue) => ({
      path: issue.path.join('.') || '(body)',
      message: issue.message,
    })),
  });
}

function notFound(): AppError {
  return new AppError({
    status: 404,
    code: 'VERIFICATION_NOT_FOUND',
    message: 'Verification not found.',
  });
}

function expired(): AppError {
  return new AppError({
    status: 410,
    code: 'VERIFICATION_EXPIRED',
    message: 'This verification has expired. Request a new code.',
  });
}

function notActive(status: string): AppError {
  return new AppError({
    status: 409,
    code: 'VERIFICATION_NOT_ACTIVE',
    message: `This verification is ${status.toLowerCase()} and can no longer be used.`,
  });
}

function invalidCode(remaining: number): AppError {
  return new AppError({
    status: 401,
    code: 'INVALID_CODE',
    message: `The code is incorrect. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
  });
}

function tooManyAttempts(): AppError {
  return new AppError({
    status: 429,
    code: 'TOO_MANY_ATTEMPTS',
    message: 'Too many incorrect attempts. Request a new code.',
  });
}

function idempotencyReused(): AppError {
  return new AppError({
    status: 409,
    code: 'IDEMPOTENCY_KEY_REUSED',
    message: 'This idempotency key was already used with a different request.',
  });
}

function idempotencyInProgress(): AppError {
  return new AppError({
    status: 409,
    code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
    message: 'A request with this idempotency key is still being processed.',
    headers: { 'retry-after': '1' },
  });
}

/**
 * Stable serialization for request hashing: object keys are sorted so the same
 * logical body always produces the same digest.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }

  return value;
}

function rateLimited(message: string, retryAfterSeconds: number): AppError {
  return new AppError({
    status: 429,
    code: 'RATE_LIMITED',
    message,
    headers: { 'retry-after': String(Math.max(1, retryAfterSeconds)) },
  });
}

export class OtpService {
  private readonly repository: OtpRepository;
  private readonly store: ChallengeStore;
  private readonly hmacSecret: string;
  private readonly hmacSecretVersion: number;
  private readonly encryptionKey: string;
  private readonly limits: OtpLimits;
  private readonly recordUsage: UsageRecorder;
  private readonly now: () => Date;
  private readonly onError: (error: unknown, context: string) => void;

  constructor(options: OtpServiceOptions) {
    this.repository = options.repository;
    this.store = options.store;
    this.hmacSecret = options.hmacSecret;
    this.hmacSecretVersion = options.hmacSecretVersion;
    this.encryptionKey = options.encryptionKey;
    this.limits = options.limits;
    this.recordUsage = options.recordUsage ?? (async () => {});
    this.now = options.now ?? (() => new Date());
    this.onError = options.onError ?? (() => {});
  }

  /**
   * Create a verification, store its challenge hash in Redis, and enqueue the
   * delivery in the same transaction as the verification row.
   *
   * The challenge is written first: if the database transaction then fails,
   * there is no outbox row, so nothing is sent, and the orphaned Redis key
   * expires on its own.
   */
  async generate(input: GenerateOtpInput, context: RequestContext): Promise<VerificationView> {
    const parsed = generateOtpInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const data = parsed.data;

    return this.withIdempotency(
      context,
      'generate',
      { email: data.email, metadata: data.metadata ?? null },
      () => this.generateParsed(data, context),
    );
  }

  private async generateParsed(
    data: GenerateOtpInput,
    context: RequestContext,
  ): Promise<VerificationView> {
    const now = this.now();
    const email = data.email;
    const emailNormalized = normalizeEmail(email);
    const metadata = data.metadata ?? null;

    await this.enforceRateLimits(context.clientId, emailNormalized, context.ip, now);

    const id = randomUUID();
    const code = generateOtpCode();
    const expiresAt = new Date(now.getTime() + this.limits.ttlSeconds * 1000);

    await this.store.create({
      id,
      hash: hashOtpCode(this.hmacSecret, id, code),
      maxAttempts: this.limits.maxAttempts,
      hmacVersion: this.hmacSecretVersion,
      ttlSeconds: this.limits.ttlSeconds,
    });

    try {
      const row = await this.repository.createWithOutbox({
        id,
        clientId: context.clientId,
        email,
        emailNormalized,
        maxAttempts: this.limits.maxAttempts,
        hmacVersion: this.hmacSecretVersion,
        metadata,
        expiresAt,
        outboxPayloadEncrypted: this.encryptDeliveryPayload({
          verificationId: id,
          clientId: context.clientId,
          to: email,
          code,
          expiresAt,
          metadata,
        }),
      });

      this.emitUsage(row.clientId, 'otp.generated', row.id);

      return toView(row, now);
    } catch (error) {
      await this.store.remove(id).catch((cleanupError: unknown) => {
        this.onError(cleanupError, 'remove orphaned otp challenge');
      });
      throw error;
    }
  }
  /**
   * Rotate the code inside an existing verification. The previous challenge is
   * invalidated, the previous pending email is superseded, and attempts reset.
   */
  async resend(input: ResendOtpInput, context: RequestContext): Promise<VerificationView> {
    const parsed = resendOtpInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const data = parsed.data;

    return this.withIdempotency(context, 'resend', { verificationId: data.verificationId }, () =>
      this.resendParsed(data, context),
    );
  }

  private async resendParsed(
    data: ResendOtpInput,
    context: RequestContext,
  ): Promise<VerificationView> {
    const now = this.now();
    const existing = await this.repository.findById(data.verificationId, context.clientId);

    if (!existing) {
      throw notFound();
    }

    if (existing.status !== 'PENDING') {
      throw notActive(existing.status);
    }

    if (existing.expiresAt.getTime() <= now.getTime()) {
      await this.repository.setStatus(existing.id, context.clientId, 'EXPIRED', now);
      throw expired();
    }

    if (existing.resendCount >= this.limits.maxResends) {
      throw rateLimited('The resend limit for this verification has been reached.', 60);
    }

    await this.enforceRateLimits(context.clientId, existing.emailNormalized, context.ip, now);

    const cooledDown = await this.store.acquireCooldown(
      existing.id,
      this.limits.resendCooldownSeconds,
    );

    if (!cooledDown) {
      throw rateLimited(
        'A code was sent recently. Wait before requesting another.',
        this.limits.resendCooldownSeconds,
      );
    }

    const code = generateOtpCode();
    const expiresAt = new Date(now.getTime() + this.limits.ttlSeconds * 1000);

    const outcome = await this.repository.rotateForResend({
      id: existing.id,
      clientId: context.clientId,
      now,
      expiresAt,
      maxResends: this.limits.maxResends,
      outboxPayloadEncrypted: this.encryptDeliveryPayload({
        verificationId: existing.id,
        clientId: context.clientId,
        to: existing.email,
        code,
        expiresAt,
        metadata: existing.metadata,
      }),
    });

    switch (outcome.kind) {
      case 'ok':
        break;
      case 'not_found':
        throw notFound();
      case 'expired':
        throw expired();
      case 'not_active':
        throw notActive(outcome.status);
      case 'max_resends':
        throw rateLimited('The resend limit for this verification has been reached.', 60);
    }

    await this.store.rotate({
      id: existing.id,
      hash: hashOtpCode(this.hmacSecret, existing.id, code),
      maxAttempts: this.limits.maxAttempts,
      hmacVersion: this.hmacSecretVersion,
      ttlSeconds: this.limits.ttlSeconds,
    });

    this.emitUsage(existing.clientId, 'otp.resent', existing.id);

    return toView(outcome.verification, now);
  }

  async verify(input: VerifyOtpInput, context: RequestContext): Promise<VerifyView> {
    const parsed = verifyOtpInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const now = this.now();
    const existing = await this.repository.findById(parsed.data.verificationId, context.clientId);

    if (!existing) {
      throw notFound();
    }

    // Idempotent: a retried verify after success is not an error.
    if (existing.status === 'VERIFIED') {
      return { ...toView(existing, now), attemptsRemaining: 0 };
    }

    if (existing.status !== 'PENDING') {
      throw notActive(existing.status);
    }

    if (existing.expiresAt.getTime() <= now.getTime()) {
      await this.repository.setStatus(existing.id, context.clientId, 'EXPIRED', now);
      throw expired();
    }

    const outcome = await this.store.verifyAndConsume(
      existing.id,
      hashOtpCode(this.hmacSecret, existing.id, parsed.data.code),
      this.hmacSecretVersion,
    );

    switch (outcome.kind) {
      case 'MATCH': {
        const verified = await this.repository.markVerified(
          existing.id,
          context.clientId,
          outcome.attempts,
          now,
        );

        if (verified) {
          this.emitUsage(verified.clientId, 'otp.verified', verified.id);

          return { ...toView(verified, now), attemptsRemaining: outcome.remaining };
        }

        // Lost a race with another successful verify.
        const latest = await this.repository.findById(existing.id, context.clientId);
        if (latest?.status === 'VERIFIED') {
          return { ...toView(latest, now), attemptsRemaining: 0 };
        }

        throw notActive(latest?.status ?? 'INVALIDATED');
      }
      case 'MISMATCH':
        await this.repository.recordAttempt(existing.id, context.clientId, outcome.attempts, now);
        throw invalidCode(outcome.remaining);
      case 'EXHAUSTED':
        await this.repository.setStatus(
          existing.id,
          context.clientId,
          'INVALIDATED',
          now,
          outcome.attempts,
        );
        throw tooManyAttempts();
      case 'STALE':
        await this.repository.setStatus(existing.id, context.clientId, 'INVALIDATED', now);
        throw notActive('INVALIDATED');
      case 'NOT_FOUND': {
        const latest = await this.repository.findById(existing.id, context.clientId);

        if (latest?.status === 'VERIFIED') {
          return { ...toView(latest, now), attemptsRemaining: 0 };
        }

        await this.repository.setStatus(existing.id, context.clientId, 'EXPIRED', now);
        throw expired();
      }
    }
  }

  async getStatus(verificationId: string, clientId: string): Promise<VerificationView> {
    const parsed = z.uuid().safeParse(verificationId);

    if (!parsed.success) {
      throw notFound();
    }

    const row = await this.repository.findById(parsed.data, clientId);

    if (!row) {
      throw notFound();
    }

    return toView(row, this.now());
  }

  async list(clientId: string, query: unknown): Promise<VerificationListPage> {
    const parsed = verificationListQuerySchema.safeParse(query);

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

    // One extra row tells us whether another page exists without a count query.
    const rows = await this.repository.listByClient(clientId, {
      limit: parsed.data.limit + 1,
      ...(before !== undefined ? { before } : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    });

    const page = rows.slice(0, parsed.data.limit);
    const now = this.now();
    const last = page.at(-1);

    return {
      items: page.map((row) => ({ ...toView(row, now), email: row.email })),
      nextCursor:
        rows.length > parsed.data.limit && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  /**
   * Operational helper used by the local `peek-outbox` script and, in Phase 5,
   * by the delivery worker. Decrypts pending payloads in memory; the code is
   * never returned by an HTTP route.
   */
  async previewPendingDeliveries(limit = 10): Promise<PendingDelivery[]> {
    const rows = await this.repository.listPendingOutbox(limit);

    return rows.map((row) => ({
      id: row.id,
      verificationId: row.verificationId,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      payload: JSON.parse(
        decryptPayload(row.payloadEncrypted, this.encryptionKey),
      ) as OtpDeliveryPayload,
    }));
  }

  /**
   * Runs `compute` at most once per (client, key, request hash) within the
   * idempotency TTL. A retry replays the stored response; a reused key with a
   * different body is rejected; a concurrent first request is told to retry.
   */
  private async withIdempotency<T>(
    context: RequestContext,
    operation: string,
    request: unknown,
    compute: () => Promise<T>,
  ): Promise<T> {
    const key = context.idempotencyKey;

    if (!key) {
      return compute();
    }

    const now = this.now();
    const requestHash = createHash('sha256')
      .update(JSON.stringify(canonicalize({ operation, request })))
      .digest('hex');
    const claim = await this.repository.claimIdempotency({
      clientId: context.clientId,
      key,
      requestHash,
      now,
      expiresAt: new Date(now.getTime() + this.limits.idempotencyTtlSeconds * 1000),
    });

    if (claim.kind === 'replay') {
      return claim.response as unknown as T;
    }

    if (claim.kind === 'reused') {
      throw idempotencyReused();
    }

    if (claim.kind === 'in_progress') {
      throw idempotencyInProgress();
    }

    try {
      const result = await compute();

      // A completion failure must not turn a successful OTP into an error; the
      // key simply expires later and a retry may create another verification.
      await this.repository
        .completeIdempotency(
          context.clientId,
          key,
          requestHash,
          result as unknown as Record<string, unknown>,
        )
        .catch((error: unknown) => this.onError(error, 'complete idempotency key'));

      return result;
    } catch (error) {
      await this.repository
        .releaseIdempotency(context.clientId, key, requestHash)
        .catch((cleanupError: unknown) => this.onError(cleanupError, 'release idempotency key'));
      throw error;
    }
  }

  private async enforceRateLimits(
    clientId: string,
    emailNormalized: string,
    ip: string | undefined,
    now: Date,
  ): Promise<void> {
    await this.checkLimit(
      `otp:rl:client:${clientId}`,
      this.limits.clientPerMinute,
      60,
      now,
      'Too many OTP requests for this client.',
    );

    if (ip) {
      await this.checkLimit(
        `otp:rl:ip:${ip}`,
        this.limits.ipPerMinute,
        60,
        now,
        'Too many OTP requests from this address.',
      );
    }

    // The email is hashed so recipient addresses never appear in Redis keys.
    const emailHash = createHash('sha256').update(emailNormalized).digest('hex').slice(0, 32);

    await this.checkLimit(
      `otp:rl:email:${clientId}:${emailHash}`,
      this.limits.emailPerHour,
      3600,
      now,
      'Too many OTP requests for this email address.',
    );
  }

  private async checkLimit(
    prefix: string,
    limit: number,
    windowSeconds: number,
    now: Date,
    message: string,
  ): Promise<void> {
    const windowMs = windowSeconds * 1000;
    const bucket = Math.floor(now.getTime() / windowMs);
    const count = await this.store.incrementRateLimit(`${prefix}:${bucket}`, windowSeconds);

    if (count > limit) {
      const windowEnd = (bucket + 1) * windowMs;
      throw rateLimited(message, Math.ceil((windowEnd - now.getTime()) / 1000));
    }
  }

  private emitUsage(clientId: string, type: UsageEventType, verificationId: string): void {
    void this.recordUsage({ clientId, type, verificationId }).catch((error: unknown) => {
      this.onError(error, 'record usage event');
    });
  }

  private encryptDeliveryPayload(input: {
    verificationId: string;
    clientId: string;
    to: string;
    code: string;
    expiresAt: Date;
    metadata: Record<string, string> | null;
  }): string {
    const payload: OtpDeliveryPayload = {
      verificationId: input.verificationId,
      clientId: input.clientId,
      to: input.to,
      code: input.code,
      expiresAt: input.expiresAt.toISOString(),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };

    return encryptPayload(JSON.stringify(payload), this.encryptionKey);
  }
}
