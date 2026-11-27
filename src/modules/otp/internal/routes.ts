import type { FastifyBaseLogger } from 'fastify';
import { type AuthGuard, requireClient } from '../../../platform/auth-context.js';
import type { AppInstance } from '../../../platform/fastify.js';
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

export function registerOtpRoutes<L extends FastifyBaseLogger>(
  app: AppInstance<L>,
  deps: OtpRouteDependencies,
): void {
  app.post(
    '/v1/otp/generate',
    { preHandler: deps.authenticate('otp:write') },
    async (request, reply) => {
      const client = requireClient(request);
      const result = await deps.service.generate(request.body as GenerateOtpInput, {
        clientId: client.clientId,
        ip: request.ip,
      });

      return reply.code(201).header('location', `/v1/otp/verifications/${result.id}`).send(result);
    },
  );

  app.post('/v1/otp/resend', { preHandler: deps.authenticate('otp:write') }, async (request) => {
    const client = requireClient(request);

    return deps.service.resend(request.body as ResendOtpInput, {
      clientId: client.clientId,
      ip: request.ip,
    });
  });

  app.post('/v1/otp/verify', { preHandler: deps.authenticate('otp:write') }, async (request) => {
    const client = requireClient(request);

    return deps.service.verify(request.body as VerifyOtpInput, {
      clientId: client.clientId,
      ip: request.ip,
    });
  });

  app.get(
    '/v1/otp/verifications/:id',
    { preHandler: deps.authenticate('otp:read') },
    async (request) => {
      const client = requireClient(request);
      const params = request.params as { id?: string };

      return deps.service.getStatus(params.id ?? '', client.clientId);
    },
  );
}
