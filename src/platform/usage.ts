/**
 * Usage events are a shared contract: modules fire them, the usage module
 * stores and queries them. Keeping the vocabulary in `platform/` lets the OTP
 * and notification modules record usage without importing `modules/usage`.
 *
 * Recording is fail-open: a metrics write must never fail an OTP request or a
 * delivery. The usage module therefore exposes an at-most-once recorder.
 */
export const USAGE_EVENT_TYPES = [
  'otp.generated',
  'otp.resent',
  'otp.verified',
  'email.sent',
  'email.failed',
] as const;

export type UsageEventType = (typeof USAGE_EVENT_TYPES)[number];

export function isUsageEventType(value: string): value is UsageEventType {
  return (USAGE_EVENT_TYPES as readonly string[]).includes(value);
}

export interface UsageEvent {
  clientId: string;
  type: UsageEventType;
  /** Correlates OTP and email events for one verification. */
  verificationId?: string;
  /** Defaults to the recorder's clock. */
  occurredAt?: Date;
  metadata?: Record<string, string>;
}

export type UsageRecorder = (event: UsageEvent) => Promise<void>;
