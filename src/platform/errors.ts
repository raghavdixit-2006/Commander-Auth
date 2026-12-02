import type { FastifyBaseLogger, FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { AppInstance } from './fastify.js';
import { type ErrorMetrics, recordHttpError } from './metrics.js';

export interface ProblemFieldError {
  path: string;
  message: string;
}

/**
 * RFC 9457 problem details. `code` is our stable machine-readable identifier;
 * clients should branch on it rather than on `title` or `detail`.
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  requestId: string;
  errors?: ProblemFieldError[];
}

export interface AppErrorOptions {
  status: number;
  code: string;
  message: string;
  errors?: ProblemFieldError[];
  /** Extra response headers, e.g. `Retry-After` on a 429. */
  headers?: Record<string, string>;
  cause?: unknown;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors?: ProblemFieldError[];
  readonly headers?: Record<string, string>;

  constructor(options: AppErrorOptions) {
    super(options.message, { cause: options.cause });
    this.name = 'AppError';
    this.status = options.status;
    this.code = options.code;
    this.errors = options.errors;
    this.headers = options.headers;
  }
}

function toProblem(
  request: FastifyRequest,
  status: number,
  code: string,
  title: string,
  detail: string,
  errors?: ProblemFieldError[],
): ProblemDetails {
  const problem: ProblemDetails = {
    type: `https://commander-auth.dev/problems/${code.toLowerCase()}`,
    title,
    status,
    detail,
    instance: request.url,
    code,
    requestId: String(request.id),
  };

  if (errors) {
    problem.errors = errors;
  }

  return problem;
}

function send(
  reply: FastifyReply,
  problem: ProblemDetails,
  headers?: Record<string, string>,
): FastifyReply {
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      reply.header(name, value);
    }
  }

  return reply
    .code(problem.status)
    .header('content-type', 'application/problem+json')
    .send(problem);
}

/** Stable codes for errors Fastify raises before a handler runs. */
function mapClientError(status: number): { code: string; title: string; detail: string } {
  switch (status) {
    case 401:
      return {
        code: 'UNAUTHORIZED',
        title: 'Unauthorized',
        detail: 'A valid API key is required.',
      };
    case 403:
      return {
        code: 'FORBIDDEN',
        title: 'Forbidden',
        detail: 'The request is not permitted.',
      };
    case 404:
      return {
        code: 'NOT_FOUND',
        title: 'Not found',
        detail: 'The requested resource does not exist.',
      };
    case 405:
      return {
        code: 'METHOD_NOT_ALLOWED',
        title: 'Method not allowed',
        detail: 'The method is not supported for this resource.',
      };
    case 413:
      return {
        code: 'PAYLOAD_TOO_LARGE',
        title: 'Payload too large',
        detail: 'The request body exceeds the configured limit.',
      };
    case 415:
      return {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        title: 'Unsupported media type',
        detail: 'The request content type is not supported.',
      };
    default:
      return {
        code: 'BAD_REQUEST',
        title: 'Bad request',
        detail: 'The request could not be processed.',
      };
  }
}

export function registerErrorHandlers<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  metrics?: ErrorMetrics,
): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      recordHttpError(metrics, request, error.status, error.code);

      return send(
        reply,
        toProblem(request, error.status, error.code, error.code, error.message, error.errors),
        error.headers,
      );
    }

    if (error.validation) {
      recordHttpError(metrics, request, 400, 'VALIDATION_ERROR');

      const errors = error.validation.map((issue) => ({
        path: issue.instancePath || '(body)',
        message: issue.message ?? 'Invalid value',
      }));

      return send(
        reply,
        toProblem(
          request,
          400,
          'VALIDATION_ERROR',
          'Validation failed',
          'The request body or parameters are invalid.',
          errors,
        ),
      );
    }

    // Fastify's own client errors (malformed JSON, unsupported content type,
    // oversized bodies) carry a 4xx statusCode. Map them to a stable code
    // instead of reporting everything as a generic 400 or a 500.
    if (typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      const mapped = mapClientError(error.statusCode);
      recordHttpError(metrics, request, error.statusCode, mapped.code);

      return send(
        reply,
        toProblem(request, error.statusCode, mapped.code, mapped.title, mapped.detail),
      );
    }

    request.log.error({ err: error }, 'unhandled error');
    recordHttpError(metrics, request, 500, 'INTERNAL_ERROR');

    return send(
      reply,
      toProblem(
        request,
        500,
        'INTERNAL_ERROR',
        'Internal server error',
        'An unexpected error occurred.',
      ),
    );
  });

  app.setNotFoundHandler((request, reply) => {
    recordHttpError(metrics, request, 404, 'NOT_FOUND');

    return send(
      reply,
      toProblem(request, 404, 'NOT_FOUND', 'Not found', 'The requested resource does not exist.'),
    );
  });
}
