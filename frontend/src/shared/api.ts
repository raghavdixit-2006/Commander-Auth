/**
 * Same-origin API client. Every path is relative (`/v1/...`); the frontend
 * server proxies `/v1` and `/docs` to the API, so no base URL is needed.
 */

export interface ProblemIssue {
  message?: string;
}

export interface ProblemPayload {
  code?: string;
  detail?: string;
  message?: string;
  errors?: ProblemIssue[];
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ApiRequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

export function describeError(payload: unknown, fallback: string): string {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    Array.isArray((payload as ProblemPayload).errors) &&
    (payload as ProblemPayload).errors !== undefined
  ) {
    const issues = (payload as ProblemPayload).errors ?? [];

    if (issues.length > 0) {
      return issues
        .map((issue) => issue.message ?? '')
        .join(' ')
        .trim();
    }
  }

  if (typeof payload === 'object' && payload !== null) {
    const problem = payload as ProblemPayload;

    if (typeof problem.detail === 'string' && problem.detail !== '') {
      return problem.detail;
    }

    if (typeof problem.message === 'string' && problem.message !== '') {
      return problem.message;
    }
  }

  return fallback;
}

/**
 * `getKey` is read on every request. The console keeps its session cookie as
 * the default credential and only sends a bearer token while API-key mode is
 * active, so a stale key can never shadow a valid cookie.
 */
export class ApiClient {
  constructor(private readonly getKey: () => string | null | undefined = () => '') {}

  async request<T = unknown>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {};
    const init: RequestInit = {
      method: options.method ?? 'GET',
      headers,
      credentials: 'same-origin',
    };

    if (options.signal !== undefined) {
      init.signal = options.signal;
    }

    const key = this.getKey()?.trim() ?? '';

    if (key !== '') {
      headers.authorization = `Bearer ${key}`;
    }

    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const response = await fetch(path, init);
    const text = await response.text();
    let payload: unknown = null;

    if (text !== '') {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const problem =
        typeof payload === 'object' && payload !== null ? (payload as ProblemPayload) : null;
      const retryHeader = response.headers.get('retry-after');
      const parsedRetry =
        retryHeader !== null && /^\d+$/.test(retryHeader.trim())
          ? Number.parseInt(retryHeader.trim(), 10)
          : undefined;

      throw new ApiError(
        response.status,
        typeof problem?.code === 'string' ? problem.code : 'REQUEST_FAILED',
        describeError(payload, `The request failed (${response.status}).`),
        parsedRetry,
      );
    }

    return payload as T;
  }
}
