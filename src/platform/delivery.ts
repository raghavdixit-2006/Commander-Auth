/**
 * The contract between the OTP module (which owns the transactional outbox)
 * and the notification module (which owns email delivery).
 *
 * It lives in `platform/` so neither module imports the other's internals. The
 * outbox is a queue of encrypted payloads; handing one off means "this row is
 * now the notification module's responsibility".
 */

/** Decrypted contents of an OTP outbox row. Never log this object. */
export interface DeliveryPayload {
  verificationId: string;
  clientId: string;
  to: string;
  code: string;
  expiresAt: string;
  metadata?: Record<string, string>;
}

export interface ClaimedOutboxDelivery {
  /** Outbox row id. */
  id: string;
  verificationId: string;
  /** Ciphertext, copied verbatim so the delivery record can be retried. */
  payloadEncrypted: string;
  payload: DeliveryPayload;
  /** Claim count after this claim (starts at 1). */
  attempts: number;
}

export interface OutboxHandoff {
  /**
   * Claims rows for delivery. Claims are leased: a worker that crashes before
   * completing a row loses it again after the lease expires.
   */
  claim(workerId: string, limit: number): Promise<ClaimedOutboxDelivery[]>;
  /**
   * Decrypts a stored ciphertext. The OTP module owns the envelope format, so
   * the notification module can retry a delivery without reading `otp.*`.
   */
  decode(payloadEncrypted: string): DeliveryPayload;
  /**
   * Marks the handoff complete. Returns false when the row was superseded
   * (the code was used or rotated) between the claim and this call.
   */
  complete(id: string): Promise<boolean>;
  /** Returns the row to the queue; the OTP module decides when to give up. */
  retry(id: string, error: string, delaySeconds: number): Promise<void>;
  /** Terminal failure; the row will never be retried. */
  dead(id: string, error: string): Promise<void>;
}
