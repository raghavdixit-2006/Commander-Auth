/**
 * Normalize an email for storage and comparison.
 *
 * Only trim and lowercase. Deliberately do NOT strip dots or plus-tags:
 * those are provider-specific conventions, and rewriting the address can
 * change where the mail actually lands.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
