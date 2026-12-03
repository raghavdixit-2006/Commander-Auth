export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendResult {
  /** Provider-side id; stored for support and delivery reconciliation. */
  id: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<SendResult>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 15_000;
/**
 * Provider responses can echo the recipient and parts of the message. Only a
 * short, sanitized excerpt is kept so a failure does not leak into logs.
 */
const MAX_ERROR_DETAIL = 300;

async function describeFailure(provider: string, response: Response): Promise<string> {
  let detail = '';

  try {
    detail = (await response.text()).slice(0, MAX_ERROR_DETAIL);
  } catch {
    // The body is best-effort context; the status alone is enough to retry.
  }

  return `${provider} responded ${response.status}${detail ? `: ${detail}` : ''}`.slice(
    0,
    MAX_ERROR_DETAIL,
  );
}

export interface MailpitProviderOptions {
  /** Base URL of the Mailpit web/API port, e.g. http://127.0.0.1:8025. */
  apiUrl: string;
  fromEmail: string;
  fromName: string;
  fetchImpl?: FetchLike;
}

/**
 * Local development provider. Mailpit accepts mail over SMTP and also exposes
 * an HTTP send endpoint, so a single `fetch`-based provider covers both
 * environments and keeps the dependency count at zero.
 */
export class MailpitEmailProvider implements EmailProvider {
  readonly name = 'mailpit';
  private readonly fetchImpl: FetchLike;

  constructor(private readonly options: MailpitProviderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<SendResult> {
    const response = await this.fetchImpl(`${this.options.apiUrl.replace(/\/$/, '')}/api/v1/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        From: { Email: this.options.fromEmail, Name: this.options.fromName },
        To: [{ Email: message.to }],
        Subject: message.subject,
        Text: message.text,
        HTML: message.html,
      }),
    });

    if (!response.ok) {
      throw new Error(await describeFailure('mailpit', response));
    }

    const body = (await response.json().catch(() => ({}))) as { ID?: string; id?: string };

    return { id: body.ID ?? body.id ?? 'mailpit-accepted' };
  }
}

export interface ResendProviderOptions {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  fetchImpl?: FetchLike;
}

/** Production provider. One HTTPS call per email; Resend handles retries at the edge. */
export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';
  private readonly fetchImpl: FetchLike;

  constructor(private readonly options: ResendProviderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<SendResult> {
    const response = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        from: `${this.options.fromName} <${this.options.fromEmail}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });

    if (!response.ok) {
      throw new Error(await describeFailure('resend', response));
    }

    const body = (await response.json()) as { id: string };

    return { id: body.id };
  }
}

export interface BrevoProviderOptions {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  fetchImpl?: FetchLike;
}

/**
 * Brevo (formerly Sendinblue) transactional API. Useful when no sending domain
 * is available yet: once a single sender address is verified, Brevo accepts the
 * message and replaces an unauthenticated sender domain with its own.
 */
export class BrevoEmailProvider implements EmailProvider {
  readonly name = 'brevo';
  private readonly fetchImpl: FetchLike;

  constructor(private readonly options: BrevoProviderOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<SendResult> {
    const response = await this.fetchImpl('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': this.options.apiKey,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        sender: { email: this.options.fromEmail, name: this.options.fromName },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });

    if (!response.ok) {
      throw new Error(await describeFailure('brevo', response));
    }

    const body = (await response.json().catch(() => ({}))) as {
      messageId?: string;
      messageIds?: string[];
    };

    const id = body.messageId ?? body.messageIds?.[0];

    if (!id) {
      throw new Error('brevo responded without a message id');
    }

    return { id };
  }
}

export interface EmailProviderConfig {
  provider: 'mailpit' | 'resend' | 'brevo';
  fromEmail: string;
  fromName: string;
  mailpitApiUrl: string;
  resendApiKey?: string;
  brevoApiKey?: string;
  fetchImpl?: FetchLike;
}

/** Builds the provider selected by `EMAIL_PROVIDER`. */
export function createEmailProvider(config: EmailProviderConfig): EmailProvider {
  if (config.provider === 'brevo') {
    if (!config.brevoApiKey) {
      throw new Error('BREVO_API_KEY is required when EMAIL_PROVIDER=brevo');
    }

    return new BrevoEmailProvider({
      apiKey: config.brevoApiKey,
      fromEmail: config.fromEmail,
      fromName: config.fromName,
      ...(config.fetchImpl !== undefined ? { fetchImpl: config.fetchImpl } : {}),
    });
  }

  if (config.provider === 'resend') {
    if (!config.resendApiKey) {
      throw new Error('RESEND_API_KEY is required when EMAIL_PROVIDER=resend');
    }

    return new ResendEmailProvider({
      apiKey: config.resendApiKey,
      fromEmail: config.fromEmail,
      fromName: config.fromName,
      ...(config.fetchImpl !== undefined ? { fetchImpl: config.fetchImpl } : {}),
    });
  }

  return new MailpitEmailProvider({
    apiUrl: config.mailpitApiUrl,
    fromEmail: config.fromEmail,
    fromName: config.fromName,
    ...(config.fetchImpl !== undefined ? { fetchImpl: config.fetchImpl } : {}),
  });
}
