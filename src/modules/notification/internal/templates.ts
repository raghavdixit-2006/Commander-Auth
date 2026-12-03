export interface EmailBranding {
  /** Shown as the sender name in the body and in the subject. */
  name: string;
  logoUrl?: string | null;
  /** Hex color, already validated by the clients module. */
  brandColor?: string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const DEFAULT_COLOR = '#111827';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatExpiry(expiresAt: Date): string {
  // UTC keeps the text deterministic regardless of the container's locale.
  return `${expiresAt.toISOString().slice(11, 16)} UTC`;
}

/**
 * Branding is applied per tenant. The template is deliberately plain: one
 * code, one expiry line, one "ignore this" line. Deliverability beats design
 * for transactional mail.
 */
export function renderOtpEmail(input: {
  code: string;
  expiresAt: Date;
  brand: EmailBranding;
}): RenderedEmail {
  const brandName = input.brand.name.trim() || 'Your account';
  const color = input.brand.brandColor ?? DEFAULT_COLOR;
  const expiry = formatExpiry(input.expiresAt);
  const subject = `${input.code} is your ${brandName} verification code`;

  const logo =
    input.brand.logoUrl !== undefined && input.brand.logoUrl !== null
      ? `<img src="${escapeHtml(input.brand.logoUrl)}" alt="${escapeHtml(brandName)}" height="32" style="display:block;margin:0 0 24px;border:0;max-height:32px;" />`
      : '';

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f4f4f5;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
            <tr>
              <td>
                ${logo}
                <p style="margin:0 0 8px;font-size:14px;color:#6b7280;">${escapeHtml(brandName)}</p>
                <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;">Your verification code</h1>
                <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#374151;">Enter this code to continue. It expires at ${expiry}.</p>
                <div style="margin:0 0 24px;padding:16px;border-radius:8px;background:#f9fafb;border:1px solid #e5e7eb;text-align:center;">
                  <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;letter-spacing:8px;font-weight:600;color:${escapeHtml(color)};">${escapeHtml(input.code)}</span>
                </div>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#6b7280;">If you did not request this code, you can safely ignore this email.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `${brandName} verification code`,
    '',
    input.code,
    '',
    `This code expires at ${expiry}.`,
    'If you did not request this code, you can safely ignore this email.',
  ].join('\n');

  return { subject, html, text };
}
