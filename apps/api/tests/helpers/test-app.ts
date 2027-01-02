import { createRunner } from '../../src/agents/runner.ts';
import { createApp, type AppDependencies } from '../../src/app.ts';
import { createAuth } from '../../src/auth/index.ts';
import { parseEnv, type Env } from '../../src/config/env.ts';
import type { JobSender } from '../../src/jobs/job-sender.ts';
import { createLogger } from '../../src/lib/logger.ts';
import { createDatabaseStorage } from '../../src/modules/files/file-storage.ts';
import type { RateLimiter } from '../../src/middleware/rate-limit.ts';
import { createVoiceServer } from '../../src/voice/voice-server.ts';
import { scripted } from './fake-model.ts';
import { fakeEars, fakeMouth } from './fake-voice.ts';

export const validEnv = {
  NODE_ENV: 'test',
  WEB_ORIGIN: 'http://localhost:5273',
  LOG_LEVEL: 'silent',
  MONGODB_URI: 'mongodb://localhost:27018/unused',
  // Fake keys: the publishable key only has to be well formed
  CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from('example.clerk.accounts.dev$').toString('base64')}`,
  CLERK_SECRET_KEY: 'sk_test_fake',
  REDIS_URL: 'redis://localhost:6380',
  LINK_SECRET: 'only-for-tests-0123456789abcdef-0123',
};

// Nobody does the work here. Tests that need it use real queues, or call the work themselves.
export const noJobs: JobSender = {
  add: () => Promise.resolve(),
  addOrLater: () => Promise.resolve(),
  addAgain: () => Promise.resolve(),
  schedule: () => Promise.resolve(),
  close: () => Promise.resolve(),
};

// Rate limits have their own tests; everywhere else they would only add a Redis dependency
const noLimits: RateLimiter = {
  limitPerIp: () => (_req, _res, next) => next(),
  limitPerUser: () => (_req, _res, next) => next(),
  dailyQuota: () => (_req, _res, next) => next(),
};

export function testApp(overrides: Partial<Env> = {}, deps: Partial<AppDependencies> = {}) {
  const env = { ...parseEnv(validEnv), ...overrides };
  const logger = createLogger(env);
  const runner =
    deps.runner ??
    createRunner({
      model: scripted('Nothing to do.'),
      logger,
      dailyTokens: env.AI_DAILY_TOKENS,
    });
  return createApp({
    env,
    logger,
    auth: createAuth(env),
    rateLimiter: noLimits,
    idempotency: () => (_req, _res, next) => next(),
    jobs: noJobs,
    files: createDatabaseStorage(),
    runner,
    voice: createVoiceServer({
      voice: { ears: fakeEars('').ears, mouth: fakeMouth().mouth },
      runner,
      logger,
      secret: env.LINK_SECRET,
      isAllowedOrigin: () => true,
    }),
    phone: null,
    payments: null,
    isReady: () => true,
    ...deps,
  });
}
