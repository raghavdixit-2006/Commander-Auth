import type { Logger } from 'pino';
import type { OutboxHandoff } from '../../../platform/delivery.js';
import type { DeliveryOutcome } from '../../../platform/metrics.js';
import type { UsageEventType, UsageRecorder } from '../../../platform/usage.js';
import type { EmailProvider } from './providers.js';
import type { NotificationRepository } from './repository.js';
import type { DeliveryRow } from './schema.js';
import { type EmailBranding, renderOtpEmail } from './templates.js';

export interface DeliveryLimits {
  /** Rows claimed per loop, for both the handoff and the send pass. */
  batchSize: number;
  /** Provider attempts before a delivery is marked DEAD. */
  maxAttempts: number;
  retryBaseSeconds: number;
  retryMaxSeconds: number;
  /** How long a `SENDING` row is exclusively owned by a worker. */
  leaseSeconds: number;
  pollIntervalMs: number;
}

export type BrandingLookup = (clientId: string) => Promise<EmailBranding | null>;

export interface DeliveryWorkerOptions {
  handoff: OutboxHandoff;
  repository: NotificationRepository;
  provider: EmailProvider;
  limits: DeliveryLimits;
  workerId: string;
  /** Used when a tenant has no branding or cannot be resolved. */
  defaultBrandName: string;
  getBranding?: BrandingLookup;
  recordUsage?: UsageRecorder;
  /** Called once per provider attempt with its outcome. */
  onDeliveryAttempt?: (outcome: DeliveryOutcome, provider: string) => void;
  logger?: Pick<Logger, 'info' | 'warn' | 'error'>;
  onError?: (error: unknown, context: string) => void;
  now?: () => Date;
}

export interface TickResult {
  /** Outbox rows moved into `email_deliveries`. */
  handedOff: number;
  sent: number;
  failed: number;
}

function describe(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/**
 * The delivery loop has two independently retrying stages:
 *
 * 1. Handoff — claim an outbox row, persist a delivery record, complete the
 *    claim. A failure here is a database/local failure; retry soon.
 * 2. Send — call the provider. A failure here is a provider/network failure;
 *    retry with exponential backoff and eventually give up.
 *
 * Keeping them separate means a Resend outage never delays new OTP handoffs,
 * and a database hiccup never burns provider attempts.
 */
export class DeliveryWorker {
  private readonly handoff: OutboxHandoff;
  private readonly repository: NotificationRepository;
  private readonly provider: EmailProvider;
  private readonly limits: DeliveryLimits;
  private readonly workerId: string;
  private readonly defaultBrandName: string;
  private readonly getBranding: BrandingLookup;
  private readonly recordUsage: UsageRecorder;
  private readonly onDeliveryAttempt: (outcome: DeliveryOutcome, provider: string) => void;
  private readonly logger?: Pick<Logger, 'info' | 'warn' | 'error'>;
  private readonly onError: (error: unknown, context: string) => void;
  private readonly now: () => Date;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(options: DeliveryWorkerOptions) {
    this.handoff = options.handoff;
    this.repository = options.repository;
    this.provider = options.provider;
    this.limits = options.limits;
    this.workerId = options.workerId;
    this.defaultBrandName = options.defaultBrandName;
    this.getBranding = options.getBranding ?? (async () => null);
    this.recordUsage = options.recordUsage ?? (async () => {});
    this.onDeliveryAttempt = options.onDeliveryAttempt ?? (() => {});
    this.logger = options.logger;
    this.onError = options.onError ?? (() => {});
    this.now = options.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) {
      return;
    }

    void this.run();
    this.timer = setInterval(() => void this.run(), this.limits.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** One pass of both stages. Exposed for tests and for one-shot runs. */
  async tick(): Promise<TickResult> {
    const handedOff = await this.handoffPending();

    return { handedOff, ...(await this.deliverDue()) };
  }

  private async run(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      const result = await this.tick();

      if (result.handedOff > 0 || result.sent > 0 || result.failed > 0) {
        this.logger?.info(result, 'delivery worker pass');
      }
    } catch (error) {
      this.onError(error, 'delivery worker pass');
      this.logger?.error({ err: error }, 'delivery worker pass failed');
    } finally {
      this.running = false;
    }
  }

  private async handoffPending(): Promise<number> {
    const claimed = await this.handoff.claim(this.workerId, this.limits.batchSize);
    let handedOff = 0;

    for (const claim of claimed) {
      const now = this.now();

      try {
        const row = await this.repository.upsertFromOutbox(
          {
            outboxId: claim.id,
            verificationId: claim.verificationId,
            clientId: claim.payload.clientId,
            provider: this.provider.name,
            payloadEncrypted: claim.payloadEncrypted,
            maxAttempts: this.limits.maxAttempts,
          },
          now,
        );

        const completed = await this.handoff.complete(claim.id);

        if (!completed) {
          // The code was verified or rotated between claim and completion.
          await this.repository.markSuperseded(row.id, now);
        }

        handedOff += 1;
      } catch (error) {
        this.onError(error, 'outbox handoff');
        await this.handoff
          .retry(claim.id, describe(error), 5)
          .catch((retryError: unknown) => this.onError(retryError, 'outbox handoff retry'));
      }
    }

    return handedOff;
  }

  private async deliverDue(): Promise<{ sent: number; failed: number }> {
    const rows = await this.repository.claimDue(
      this.workerId,
      this.limits.batchSize,
      this.now(),
      this.limits.leaseSeconds,
    );

    let sent = 0;
    let failed = 0;

    for (const row of rows) {
      const outcome = await this.deliverOne(row);

      if (outcome === 'sent') {
        sent += 1;
      } else {
        failed += 1;
      }
    }

    return { sent, failed };
  }

  private async deliverOne(row: DeliveryRow): Promise<'sent' | 'failed'> {
    try {
      const payload = this.handoff.decode(row.payloadEncrypted);
      const branding = await this.getBranding(row.clientId);
      const rendered = renderOtpEmail({
        code: payload.code,
        expiresAt: new Date(payload.expiresAt),
        brand: branding ?? { name: this.defaultBrandName },
      });

      const result = await this.provider.send({ to: payload.to, ...rendered });
      const now = this.now();

      await this.repository.markSent(row.id, result.id, now);
      this.emitUsage(row, 'email.sent');
      this.onDeliveryAttempt('sent', this.provider.name);
      this.logger?.info(
        {
          deliveryId: row.id,
          verificationId: row.verificationId,
          provider: this.provider.name,
          attempt: row.attempts,
        },
        'otp email sent',
      );

      return 'sent';
    } catch (error) {
      const dead = row.attempts >= row.maxAttempts;
      const delaySeconds = dead ? 0 : this.backoffSeconds(row.attempts);
      const now = this.now();
      const nextAttemptAt = new Date(now.getTime() + delaySeconds * 1000);

      await this.repository.markAttemptFailed(row.id, describe(error), dead, nextAttemptAt, now);
      this.onDeliveryAttempt(dead ? 'dead' : 'retry', this.provider.name);

      if (dead) {
        this.emitUsage(row, 'email.failed');
      }

      this.onError(error, 'send otp email');
      this.logger?.warn(
        {
          deliveryId: row.id,
          verificationId: row.verificationId,
          attempt: row.attempts,
          maxAttempts: row.maxAttempts,
          dead,
          retryInSeconds: delaySeconds,
        },
        'otp email delivery failed',
      );

      return 'failed';
    }
  }

  private emitUsage(row: DeliveryRow, type: UsageEventType): void {
    void this.recordUsage({
      clientId: row.clientId,
      type,
      verificationId: row.verificationId,
    }).catch((error: unknown) => {
      this.onError(error, 'record usage event');
    });
  }

  private backoffSeconds(attempts: number): number {
    const exponent = Math.max(0, attempts - 1);
    return Math.min(this.limits.retryMaxSeconds, this.limits.retryBaseSeconds * 2 ** exponent);
  }
}
