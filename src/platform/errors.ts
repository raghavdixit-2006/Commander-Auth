import type { FastifyBaseLogger, FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { AppInstance } from './fastify.js';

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
    type: `https://otpaas.dev/problems/${code.toLowerCase()}`,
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

export function registerErrorHandlers<L extends FastifyBaseLogger>(app: AppInstance<L>): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return send(
        reply,
        toProblem(request, error.status, error.code, error.code, error.message, error.errors),
        error.headers,
      );
    }

    if (error.validation) {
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

    // Fastify's own client errors (malformed JSON, unsupported content type)
    // carry a 4xx statusCode. Without this they would be reported as 500s.
    if (typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      return send(
        reply,
        toProblem(
          request,
          error.statusCode,
          'BAD_REQUEST',
          'Bad request',
          'The request could not be processed.',
        ),
      );
    }

    request.log.error({ err: error }, 'unhandled error');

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

  app.setNotFoundHandler((request, reply) =>
    send(
      reply,
      toProblem(request, 404, 'NOT_FOUND', 'Not found', 'The requested resource does not exist.'),
    ),
  );
}
