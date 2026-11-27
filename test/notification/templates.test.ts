import { describe, expect, it } from 'vitest';
import { renderOtpEmail } from '../../src/modules/notification/internal/templates.js';

const expiresAt = new Date('2026-01-01T12:34:56.000Z');

describe('renderOtpEmail', () => {
  it('puts the code and brand in the subject', () => {
    const email = renderOtpEmail({ code: '123456', expiresAt, brand: { name: 'Acme' } });

    expect(email.subject).toBe('123456 is your Acme verification code');
  });

  it('renders the code and UTC expiry in both parts', () => {
    const email = renderOtpEmail({ code: '123456', expiresAt, brand: { name: 'Acme' } });

    expect(email.html).toContain('123456');
    expect(email.html).toContain('12:34 UTC');
    expect(email.text).toContain('123456');
    expect(email.text).toContain('12:34 UTC');
  });

  it('applies the tenant brand color and logo', () => {
    const email = renderOtpEmail({
      code: '123456',
      expiresAt,
      brand: { name: 'Acme', brandColor: '#ff0000', logoUrl: 'https://cdn.test/logo.png' },
    });

    expect(email.html).toContain('#ff0000');
    expect(email.html).toContain('https://cdn.test/logo.png');
  });

  it('escapes brand text and omits an absent logo', () => {
    const email = renderOtpEmail({
      code: '123456',
      expiresAt,
      brand: { name: '<script>alert(1)</script>' },
    });

    expect(email.html).not.toContain('<script>alert(1)</script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).not.toContain('<img');
    expect(email.subject).toContain('<script>alert(1)</script>');
  });

  it('falls back to a neutral brand name', () => {
    const email = renderOtpEmail({ code: '123456', expiresAt, brand: { name: '   ' } });

    expect(email.text.startsWith('Your account verification code')).toBe(true);
  });
});
