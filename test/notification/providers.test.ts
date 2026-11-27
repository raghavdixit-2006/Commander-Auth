import { describe, expect, it } from 'vitest';
import {
  createEmailProvider,
  MailpitEmailProvider,
  ResendEmailProvider,
} from '../../src/modules/notification/internal/providers.js';

const message = {
  to: 'user@example.test',
  subject: 'Your code',
  html: '<p>123456</p>',
  text: '123456',
};

interface Captured {
  url: string;
  init?: RequestInit;
}

function capture(body: unknown, status = 200): { calls: Captured[]; fetchImpl: typeof fetch } {
  const calls: Captured[] = [];

  return {
    calls,
    fetchImpl: (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch,
  };
}

describe('MailpitEmailProvider', () => {
  it('sends through the Mailpit HTTP API', async () => {
    const { calls, fetchImpl } = capture({ ID: 'mailpit-1' });
    const provider = new MailpitEmailProvider({
      apiUrl: 'http://127.0.0.1:8025/',
      fromEmail: 'no-reply@otpaas.local',
      fromName: 'OTPaaS',
      fetchImpl,
    });

    const result = await provider.send(message);

    expect(result.id).toBe('mailpit-1');
    expect(calls[0]?.url).toBe('http://127.0.0.1:8025/api/v1/send');
    expect(calls[0]?.init?.method).toBe('POST');

    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      From: { Email: 'no-reply@otpaas.local', Name: 'OTPaaS' },
      To: [{ Email: 'user@example.test' }],
      Subject: 'Your code',
      HTML: '<p>123456</p>',
      Text: '123456',
    });
  });

  it('throws with the status when Mailpit rejects the message', async () => {
    const { fetchImpl } = capture({ error: 'nope' }, 422);
    const provider = new MailpitEmailProvider({
      apiUrl: 'http://127.0.0.1:8025',
      fromEmail: 'no-reply@otpaas.local',
      fromName: 'OTPaaS',
      fetchImpl,
    });

    await expect(provider.send(message)).rejects.toThrow(/mailpit responded 422/);
  });
});

describe('ResendEmailProvider', () => {
  it('authenticates and sends the provider payload', async () => {
    const { calls, fetchImpl } = capture({ id: 're_123' });
    const provider = new ResendEmailProvider({
      apiKey: 're_secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'OTPaaS',
      fetchImpl,
    });

    const result = await provider.send(message);

    expect(result.id).toBe('re_123');
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect((calls[0]?.init?.headers as Record<string, string> | undefined)?.authorization).toBe(
      'Bearer re_secret',
    );

    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      from: 'OTPaaS <no-reply@example.com>',
      to: ['user@example.test'],
      subject: 'Your code',
    });
  });

  it('throws with the status when Resend rejects the message', async () => {
    const { fetchImpl } = capture({ message: 'domain not verified' }, 403);
    const provider = new ResendEmailProvider({
      apiKey: 're_secret',
      fromEmail: 'no-reply@example.com',
      fromName: 'OTPaaS',
      fetchImpl,
    });

    await expect(provider.send(message)).rejects.toThrow(/resend responded 403/);
  });
});

describe('createEmailProvider', () => {
  const base = {
    fromEmail: 'no-reply@example.com',
    fromName: 'OTPaaS',
    mailpitApiUrl: 'http://127.0.0.1:8025',
  };

  it('builds Mailpit by default', () => {
    expect(createEmailProvider({ ...base, provider: 'mailpit' }).name).toBe('mailpit');
  });

  it('refuses Resend without an API key', () => {
    expect(() => createEmailProvider({ ...base, provider: 'resend' })).toThrow(
      /RESEND_API_KEY is required/,
    );
  });

  it('builds Resend when a key is present', () => {
    expect(createEmailProvider({ ...base, provider: 'resend', resendApiKey: 're_x' }).name).toBe(
      'resend',
    );
  });
});
