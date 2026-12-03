import type { ClaimedOutboxDelivery, OutboxHandoff } from '../../../platform/delivery.js';
import { decryptPayload } from './crypto.js';
import type { OtpRepository } from './repository.js';
import type { OtpDeliveryPayload } from './schema.js';

export interface OutboxHandoffOptions {
  repository: OtpRepository;
  encryptionKey: string;
  /** Claims after this many attempts are marked DEAD instead of retried. */
  maxAttempts: number;
  /** How long a claim stays valid before another worker may take the row. */
  leaseSeconds: number;
  now?: () => Date;
  onError?: (error: unknown, context: string) => void;
}

/**
 * The OTP side of the delivery handoff.
 *
 * The outbox row and the verification row commit together, so nothing is lost
 * if the process dies between `generate` and the worker picking the row up.
 * This adapter only moves rows through the handoff states; it never sends mail.
 */
export function createOutboxHandoff(options: OutboxHandoffOptions): OutboxHandoff {
  const now = options.now ?? (() => new Date());
  const report = options.onError ?? (() => {});
  const decode = (payloadEncrypted: string): OtpDeliveryPayload =>
    JSON.parse(decryptPayload(payloadEncrypted, options.encryptionKey)) as OtpDeliveryPayload;

  return {
    async claim(workerId, limit) {
      const rows = await options.repository.claimOutbox(
        workerId,
        limit,
        now(),
        options.leaseSeconds,
      );
      const claimed: ClaimedOutboxDelivery[] = [];

      for (const row of rows) {
        try {
          claimed.push({
            id: row.id,
            verificationId: row.verificationId,
            payloadEncrypted: row.payloadEncrypted,
            payload: decode(row.payloadEncrypted),
            attempts: row.attempts,
          });
        } catch (error) {
          // An undecryptable row can never be delivered. Burn it rather than
          // retrying forever and blocking the queue.
          report(error, 'decrypt otp outbox payload');
          await options.repository
            .markOutboxDead(row.id, 'Payload could not be decrypted', now())
            .catch((markError: unknown) => report(markError, 'mark outbox dead'));
        }
      }

      return claimed;
    },

    complete(id) {
      return options.repository.markOutboxSent(id, now());
    },

    decode(payloadEncrypted) {
      return decode(payloadEncrypted);
    },

    async retry(id, error, delaySeconds) {
      const current = now();
      const availableAt = new Date(current.getTime() + delaySeconds * 1000);

      await options.repository.releaseOutbox(id, error, availableAt, current, options.maxAttempts);
    },

    async dead(id, error) {
      await options.repository.markOutboxDead(id, error, now());
    },
  };
}
