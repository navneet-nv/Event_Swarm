import mongoose from 'mongoose';
import { createRunner } from '../../src/agents/runner.ts';
import { createApp } from '../../src/app.ts';
import type { AuthProvider } from '../../src/auth/auth-provider.ts';
import { parseEnv } from '../../src/config/env.ts';
import { applyCollectionRules } from '../../src/lib/collection-rules.ts';
import { createJobSender } from '../../src/jobs/job-sender.ts';
import { createProcessors } from '../../src/jobs/processors.ts';
import { startWorkers } from '../../src/jobs/workers.ts';
import { connectDb, isDbReady } from '../../src/lib/db.ts';
import { createHttpServer } from '../../src/lib/http-server.ts';
import { createDatabaseStorage } from '../../src/modules/files/file-storage.ts';
import { createLogger } from '../../src/lib/logger.ts';
import { connectRedis, createWorkerRedis } from '../../src/lib/redis.ts';
import { noteFailedJob } from '../../src/modules/jobs/failed-job.service.ts';
import { createOriginCheck } from '../../src/middleware/cors.ts';
import { createIdempotency } from '../../src/middleware/idempotency.ts';
import { createRateLimiter } from '../../src/middleware/rate-limit.ts';
import '../../src/scripts/models.ts';
import { createVoiceServer } from '../../src/voice/voice-server.ts';
import { ruleModel } from '../helpers/fake-model.ts';
import { fakeEars, fakeMouth } from '../helpers/fake-voice.ts';
import { validEnv } from '../helpers/test-app.ts';

// What the browser tests of apps/web talk to: the real API, with its own database and Redis keys.
// Only sign-in is replaced. It believes "Bearer e2e:somebody@example.test", which the real one does
// not.
const env = parseEnv({
  ...validEnv,
  LOG_LEVEL: 'error',
  MONGODB_URI: process.env['TEST_MONGODB_URI'] ?? 'mongodb://localhost:27018',
  REDIS_URL: process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6380/15',
});
const logger = createLogger(env);
const uri = new URL(env.MONGODB_URI);
uri.pathname = '/elswarm-e2e';
await connectDb(uri.toString(), { autoIndex: true });
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
await applyCollectionRules();
const redis = await connectRedis(env.REDIS_URL, logger);

const auth: AuthProvider = {
  middleware: (_req, _res, next) => next(),
  getClerkUserId: (req) =>
    /^Bearer e2e:(\S+@example\.test)$/.exec(req.get('authorization') ?? '')?.[1] ?? null,
  fetchProfile: (email) => Promise.resolve({ email, name: email.split('@')[0] ?? email }),
  fetchVerifiedEmails: (email) => Promise.resolve([email.toLowerCase()]),
  deleteUser: () => Promise.resolve(),
};
const prefix = 'elswarm-e2e';
const jobs = createJobSender({ connection: redis, logger, prefix: `${prefix}-jobs` });
startWorkers({
  connection: createWorkerRedis(env.REDIS_URL, logger),
  logger,
  prefix: `${prefix}-jobs`,
  processors: createProcessors({
    jobs,
    logger,
    email: null,
    files: createDatabaseStorage(),
    scan: null,
  }),
  onFailed: noteFailedJob,
});
const runner = createRunner({ model: ruleModel, logger, dailyTokens: env.AI_DAILY_TOKENS });
// The browser sends a tone instead of a voice, and this is what is understood
const voice = createVoiceServer({
  voice: { ears: fakeEars('The keynote is 30 minutes late').ears, mouth: fakeMouth().mouth },
  runner,
  logger,
  secret: env.LINK_SECRET,
  isAllowedOrigin: createOriginCheck(env),
});
const app = createApp({
  env,
  logger,
  auth,
  rateLimiter: createRateLimiter({ redis, logger, prefix }),
  idempotency: createIdempotency({ redis, logger, prefix }),
  jobs,
  files: createDatabaseStorage(),
  runner,
  voice,
  isReady: () => isDbReady() && redis.status === 'ready',
});
const server = createHttpServer(app);
voice.attach(server);
server.listen(4100);
