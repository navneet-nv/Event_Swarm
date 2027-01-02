import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { AuthProvider } from './auth/auth-provider.ts';
import type { Env } from './config/env.ts';
import type { Runner } from './agents/runner.ts';
import type { JobSender } from './jobs/job-sender.ts';
import type { Logger } from './lib/logger.ts';
import { safePath } from './lib/safe-path.ts';
import { withTrace } from './lib/trace.ts';
import type { RateLimiter } from './middleware/rate-limit.ts';
import { createMcpRouter } from './mcp/mcp.routes.ts';
import { createCors } from './middleware/cors.ts';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.ts';
import type { Idempotency } from './middleware/idempotency.ts';
import { requestId } from './middleware/request-id.ts';
import type { FileStorage } from './modules/files/file-storage.ts';
import { createCalendarRouter } from './modules/attendee/attendee.routes.ts';
import { createPaymentRouter } from './modules/payments/payment.routes.ts';
import type { PaymentProvider } from './payments/provider.ts';
import { createPhoneRouter } from './modules/calls/phone.routes.ts';
import { createLinkRouter } from './modules/files/file.routes.ts';
import { createHealthRouter } from './modules/health/health.routes.ts';
import { createMailRouter } from './modules/messages/mail.routes.ts';
import { createPublicRouter } from './modules/public/public.routes.ts';
import type { PhoneService } from './phone/phone.ts';
import { createApiRouter } from './routes.ts';
import type { VoiceServer } from './voice/voice-server.ts';

export type AppDependencies = {
  env: Env;
  logger: Logger;
  auth: AuthProvider;
  rateLimiter: RateLimiter;
  idempotency: Idempotency;
  jobs: JobSender;
  files: FileStorage;
  runner: Runner;
  voice: VoiceServer;
  /** null = no phone service is connected. */
  phone: PhoneService | null;
  /** null = no payment service is connected. */
  payments: PaymentProvider | null;
  isReady: () => boolean;
};

const MINUTE_MS = 60_000;

/** Builds the app without listening, so tests can call it directly. */
export function createApp(dependencies: AppDependencies): Express {
  const { env, logger, rateLimiter, isReady } = dependencies;
  const app = express();
  // Render puts exactly one proxy in front of us; trust only that hop for the client IP
  if (env.NODE_ENV === 'production') app.set('trust proxy', 1);

  app.use(requestId);
  // Everything that is logged for this request, and for the jobs that it starts, has its ID
  app.use((req, _res, next) => withTrace({ requestId: req.requestId }, next));
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => String(res.getHeader('X-Request-Id')),
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
      serializers: {
        // Method and path only: query strings, bodies and headers can hold private data
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: safePath(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );
  app.use(createCors(env));
  app.use(createHealthRouter(isReady));
  app.use(
    '/api/v1',
    rateLimiter.limitPerIp(1200, MINUTE_MS),
    createLinkRouter(dependencies),
    createMcpRouter(dependencies),
    createMailRouter(dependencies),
    createPhoneRouter(dependencies),
    createPaymentRouter(dependencies),
    createCalendarRouter(dependencies),
    createPublicRouter(dependencies),
    createApiRouter(dependencies),
  );
  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
