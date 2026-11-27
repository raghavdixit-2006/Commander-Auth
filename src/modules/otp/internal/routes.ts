import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
import { BEARER_SECURITY, errorResponses } from '../../../platform/openapi.js';
import type {
  GenerateOtpInput,
  ResendOtpInput,
  VerificationView,
  VerifyOtpInput,
} from './schema.js';
import type { RequestContext, VerifyView } from './service.js';

/** Narrow surface the routes need. `OtpService` implements it. */
export interface OtpApi {
  generate(input: GenerateOtpInput, context: RequestContext): Promise<VerificationView>;
  resend(input: ResendOtpInput, context: RequestContext): Promise<VerificationView>;
  verify(input: VerifyOtpInput, context: RequestContext): Promise<VerifyView>;
  getStatus(verificationId: string, clientId: string): Promise<VerificationView>;
}

export interface OtpRouteDependencies {
  authenticate: AuthGuard;
  service: OtpApi;
}

const verificationResponse: Record<string, unknown> = {
  type: 'object',
  required: [
    'id',
    'status',
    'attempts',
    'maxAttempts',
    'resendCount',
    'expiresAt',
    'verifiedAt',
    'createdAt',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    status: { type: 'string', enum: ['PENDING', 'VERIFIED', 'EXPIRED', 'INVALIDATED'] },
    attempts: { type: 'integer', minimum: 0 },
    maxAttempts: { type: 'integer', minimum: 1 },
    resendCount: { type: 'integer', minimum: 0 },
    expiresAt: { type: 'string', format: 'date-time' },
    verifiedAt: { type: 'string', format: 'date-time', nullable: true },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

const verifyResponse: Record<string, unknown> = {
  ...verificationResponse,
  required: [...(verificationResponse.required as string[]), 'attemptsRemaining'],
  properties: {
    ...(verificationResponse.properties as Record<string, unknown>),
    attemptsRemaining: { type: 'integer', minimum: 0 },
  },
};

const generateBody: Record<string, unknown> = {
  type: 'object',
  required: ['email'],
  properties: {
    email: {
      type: 'string',
      description:
        'Recipient email address. Surrounding whitespace is trimmed and the address format is validated by the service.',
    },
    metadata: {
      type: 'object',
      additionalProperties: { type: 'string' },
      description: 'Free-form string map carried through to the delivery payload.',
    },
  },
};

const resendBody: Record<string, unknown> = {
  type: 'object',
  required: ['verificationId'],
  properties: { verificationId: { type: 'string', format: 'uuid' } },
};

const verifyBody: Record<string, unknown> = {
  type: 'object',
  required: ['verificationId', 'code'],
  properties: {
    verificationId: { type: 'string', format: 'uuid' },
    code: { type: 'string', pattern: '^\\d{6}$', description: 'Exactly six digits.' },
  },
};

const statusParams: Record<string, unknown> = {
  type: 'object',
  required: ['id'],
  properties: {
    id: {
      type: 'string',
      description: 'Verification UUID. Unknown ids and other tenants both return 404.',
    },
  },
};

export function registerOtpRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: OtpRouteDependencies,
): void {
  app.post(
    '/v1/otp/generate',
    {
      preHandler: deps.authenticate('otp:write'),
      schema: {
        tags: ['OTP'],
        summary: 'Generate a verification',
        description:
          'Creates a verification, stores an encrypted delivery in the outbox, and returns the verification state. The code is only sent by email.',
        security: BEARER_SECURITY,
        body: generateBody,
        response: {
          201: verificationResponse,
          ...errorResponses(),
        },
      },
    },
    async (request, reply) => {
      const client = requireClient(request);
      const result = await deps.service.generate(request.body as GenerateOtpInput, {
        clientId: client.clientId,
        ip: request.ip,
      });

      return reply.code(201).header('location', `/v1/otp/verifications/${result.id}`).send(result);
    },
  );

  app.post(
    '/v1/otp/resend',
    {
      preHandler: deps.authenticate('otp:write'),
      schema: {
        tags: ['OTP'],
        summary: 'Resend a verification code',
        description:
          'Rotates the code inside the same verification, resets attempts, restarts the TTL, and supersedes the previous pending email. Only the newest code is valid.',
        security: BEARER_SECURITY,
        body: resendBody,
        response: {
          200: verificationResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);

      return deps.service.resend(request.body as ResendOtpInput, {
        clientId: client.clientId,
        ip: request.ip,
      });
    },
  );

  app.post(
    '/v1/otp/verify',
    {
      preHandler: deps.authenticate('otp:write'),
      schema: {
        tags: ['OTP'],
        summary: 'Verify a code',
        description:
          'Atomically consumes the code on success. Verifying an already-verified challenge is idempotent and returns success with `attemptsRemaining: 0`.',
        security: BEARER_SECURITY,
        body: verifyBody,
        response: {
          200: verifyResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);

      return deps.service.verify(request.body as VerifyOtpInput, {
        clientId: client.clientId,
        ip: request.ip,
      });
    },
  );

  app.get(
    '/v1/otp/verifications/:id',
    {
      preHandler: deps.authenticate('otp:read'),
      schema: {
        tags: ['OTP'],
        summary: 'Get a verification',
        description: 'Returns the current state of a verification owned by the caller.',
        security: BEARER_SECURITY,
        params: statusParams,
        response: {
          200: verificationResponse,
          ...errorResponses(),
        },
      },
    },
    async (request) => {
      const client = requireClient(request);
      const params = request.params as { id?: string };

      return deps.service.getStatus(params.id ?? '', client.clientId);
    },
  );
}
