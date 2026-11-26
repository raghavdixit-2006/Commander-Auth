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
  cause?: unknown;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors?: ProblemFieldError[];

  constructor(options: AppErrorOptions) {
    super(options.message, { cause: options.cause });
    this.name = 'AppError';
    this.status = options.status;
    this.code = options.code;
    this.errors = options.errors;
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

function send(reply: FastifyReply, problem: ProblemDetails): FastifyReply {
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
