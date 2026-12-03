import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from './fastify.js';

/**
 * Baseline response headers for an API that returns JSON and never renders
 * HTML. They are applied to every response, including errors and the docs UI.
 *
 * - `nosniff` stops browsers from guessing a content type.
 * - `DENY` blocks framing (no clickjacking surface).
 * - `no-referrer` keeps request URLs out of third-party referrer headers.
 * - `no-store` prevents caches from retaining OTP responses.
 */
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

export function registerSecurityHeaders<L extends FastifyBaseLogger>(app: AppInstance<L>): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) {
        reply.header(name, value);
      }
    }

    return payload;
  });
}
