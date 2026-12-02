import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';

// Same local convenience as the API and worker.
if (existsSync('.env')) {
  loadEnvFile('.env');
}

const API_URL = (process.env.CAUTH_API_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');
const API_KEY = process.env.CAUTH_API_KEY;
const PORT = Number(process.env.DEMO_PORT ?? 3000);
const MAX_BODY_BYTES = 10_000;

if (!API_KEY) {
  console.error(
    [
      'CAUTH_API_KEY is missing.',
      '',
      'Create a key and add it to .env (or set it in this terminal):',
      '  pnpm create-api-key -- --email admin@acme.test --label "demo app"',
      '  $env:CAUTH_API_KEY = "cauth_live_..."',
      '',
      'Then run: pnpm demo',
    ].join('\n'),
  );
  process.exit(1);
}

const page = await readFile(join(import.meta.dirname, 'index.html'), 'utf8');

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;

    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Request body is too large.');
    }

    chunks.push(buffer);
  }

  if (size === 0) {
    return {};
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function callApi(
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; payload: unknown }> {
  let response: Response;

  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(
      502,
      `Cannot reach the OTP API at ${API_URL}. Is "pnpm dev" running in another terminal?`,
    );
  }

  const text = await response.text();
  let payload: unknown;

  try {
    payload = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    payload = { detail: text.slice(0, 500) };
  }

  return { status: response.status, payload };
}

async function generate(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = await readJson(request);

  if (!isRecord(body) || typeof body.email !== 'string' || body.email.trim() === '') {
    throw new HttpError(400, 'Enter an email address.');
  }

  const result = await callApi('/v1/otp/generate', { email: body.email.trim() });
  sendJson(response, result.status, result.payload);
}

async function verify(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = await readJson(request);

  if (
    !isRecord(body) ||
    typeof body.verificationId !== 'string' ||
    typeof body.code !== 'string' ||
    body.code.trim() === ''
  ) {
    throw new HttpError(400, 'Enter the code from the email.');
  }

  const result = await callApi('/v1/otp/verify', {
    verificationId: body.verificationId,
    code: body.code.trim(),
  });
  sendJson(response, result.status, result.payload);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);

  try {
    if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      response.end(page);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/generate') {
      await generate(request, response);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/verify') {
      await verify(request, response);
      return;
    }

    sendJson(response, 404, { error: 'Not found.' });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { error: error.message });
      return;
    }

    // Log the error itself, never the request body (it contains email addresses).
    console.error('demo request failed', error);
    sendJson(response, 500, { error: 'Unexpected demo server error.' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Commander Auth demo running at http://localhost:${PORT}`);
  console.log(`Using API at ${API_URL}`);
});
