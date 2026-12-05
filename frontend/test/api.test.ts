import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../src/shared/api.js';

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function installFetch(): void {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ApiClient', () => {
  it('sends no authorization header when no key is active', async () => {
    installFetch();
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));

    const client = new ApiClient();
    await client.request('/v1/console/me');

    const init = fetchMock.mock.calls[0]?.[1];

    expect(init?.credentials).toBe('same-origin');
    expect(init?.headers).toEqual({});
    expect(init?.body).toBeUndefined();
  });

  it('sends a trimmed bearer token while API-key mode is active', async () => {
    installFetch();
    fetchMock.mockResolvedValue(jsonResponse(200, {}));

    const client = new ApiClient(() => '  cauth_live_example  ');
    await client.request('/v1/projects');

    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
      authorization: 'Bearer cauth_live_example',
    });
  });

  it('serialises a JSON body and sets the content type', async () => {
    installFetch();
    fetchMock.mockResolvedValue(jsonResponse(201, { id: 'project_1' }));

    const client = new ApiClient();
    await client.request('/v1/projects', {
      method: 'POST',
      body: { name: 'Production', allowedOrigins: [] },
    });

    const init = fetchMock.mock.calls[0]?.[1];

    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'content-type': 'application/json' });
    expect(init?.body).toBe('{"name":"Production","allowedOrigins":[]}');
  });

  it('returns the parsed payload and tolerates an empty body', async () => {
    installFetch();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { items: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const client = new ApiClient();

    await expect(client.request('/v1/projects')).resolves.toEqual({ items: [] });
    await expect(client.request('/v1/projects/x', { method: 'DELETE' })).resolves.toBeNull();
  });

  it('uses problem+json detail for the error message and keeps the code', async () => {
    installFetch();
    fetchMock.mockResolvedValue(
      jsonResponse(403, {
        code: 'INVALID_ORIGIN',
        detail: 'The request origin is not allowed.',
      }),
    );

    const client = new ApiClient();
    const error = await client
      .request('/v1/otp/generate', { method: 'POST' })
      .catch((reason) => reason);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      code: 'INVALID_ORIGIN',
      message: 'The request origin is not allowed.',
    });
  });

  it('joins validation issue messages before falling back to detail', async () => {
    installFetch();
    fetchMock.mockResolvedValue(
      jsonResponse(422, {
        code: 'VALIDATION_FAILED',
        detail: 'Request validation failed.',
        errors: [{ message: 'email must be an email' }, { message: 'scopes must not be empty' }],
      }),
    );

    const client = new ApiClient();
    const error = await client
      .request('/v1/otp/generate', { method: 'POST' })
      .catch((reason) => reason);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe('email must be an email scopes must not be empty');
  });

  it('surfaces a 401 as ApiError so the console can sign out', async () => {
    installFetch();
    fetchMock.mockResolvedValue(
      jsonResponse(401, { code: 'UNAUTHORIZED', detail: 'Authentication required.' }),
    );

    const client = new ApiClient(() => 'cauth_live_revoked');

    await expect(client.request('/v1/console/me')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  });

  it('falls back to a status message for a non-JSON error body', async () => {
    installFetch();
    fetchMock.mockResolvedValue(new Response('upstream unavailable', { status: 502 }));

    const client = new ApiClient();
    const error = await client.request('/v1/usage/summary').catch((reason) => reason);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      code: 'REQUEST_FAILED',
      message: 'The request failed (502).',
    });
  });

  it('parses integer retry-after headers onto ApiError.retryAfterSeconds', async () => {
    installFetch();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: 'RATE_LIMITED', detail: 'Slow down.' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '24' },
      }),
    );

    const client = new ApiClient();
    const error = await client
      .request('/v1/console/auth/signup/resend', { method: 'POST' })
      .catch((reason) => reason);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).retryAfterSeconds).toBe(24);
  });
});
