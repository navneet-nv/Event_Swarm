import { createApp } from './app.ts';
import { createEmbedder } from './agents/embedder.ts';
import { createModel } from './agents/index.ts';
import { createRunner } from './agents/runner.ts';
import { createAuth } from './auth/index.ts';
import { loadEnvOrExit } from './config/load-env.ts';
import { createJobSender } from './jobs/job-sender.ts';
import { runJobs } from './jobs/run-jobs.ts';
import { connectServicesOrExit } from './lib/connect-services.ts';
import { disconnectDb, isDbReady } from './lib/db.ts';
import { createHttpServer } from './lib/http-server.ts';
import { createLogger } from './lib/logger.ts';
import { closeRedis } from './lib/redis.ts';
import { createReports } from './lib/reports.ts';
import { createShutdown, drain } from './lib/shutdown.ts';
import { createOriginCheck } from './middleware/cors.ts';
import { createIdempotency } from './middleware/idempotency.ts';
import { createRateLimiter } from './middleware/rate-limit.ts';
import { createDatabaseStorage } from './modules/files/file-storage.ts';
import { createArticleSearch } from './modules/helpline/helpline.service.ts';
import { createPayments } from './payments/index.ts';
import { createPhone } from './phone/index.ts';
import { createVoice } from './voice/index.ts';
import { createVoiceServer } from './voice/voice-server.ts';

const env = loadEnvOrExit();
const reports = createReports(env);
const logger = createLogger(env, undefined, reports.report);
const redis = await connectServicesOrExit(env, logger);
const jobs = createJobSender({ connection: redis, logger });
const runner = createRunner({
  model: createModel(env, logger),
  logger,
  dailyTokens: env.AI_DAILY_TOKENS,
  search: createArticleSearch(createEmbedder(env), logger),
});
const phone = createPhone(env);
const voice = createVoiceServer({
  voice: createVoice(env),
  runner,
  logger,
  secret: env.LINK_SECRET,
  phone,
  isAllowedOrigin: createOriginCheck(env),
});

const app = createApp({
  env,
  logger,
  auth: createAuth(env),
  rateLimiter: createRateLimiter({ redis, logger }),
  idempotency: createIdempotency({ redis, logger }),
  jobs,
  files: createDatabaseStorage(),
  runner,
  voice,
  phone,
  payments: createPayments(env),
  isReady: () => isDbReady() && redis.status === 'ready',
});
const server = createHttpServer(app);
voice.attach(server);
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'api listening'));

const running = env.RUN_WORKER_IN_PROCESS ? await runJobs({ env, logger, jobs }) : null;
if (running) logger.info('worker running inside the api');

const shutdown = createShutdown({
  // Talks and runs first: both keep a connection open, and the server waits for those
  finishWork: async () => {
    await voice.close();
    await runner.close();
    await Promise.all([drain(server), running?.finish()]);
  },
  closeResources: async () => {
    await jobs.close();
    await reports.close();
    await Promise.all([closeRedis(redis), running?.disconnect(), disconnectDb()]);
  },
  logger,
  exit: (code) => process.exit(code),
  // Render kills the process after 30 s, and a job may need longer than a request
  timeoutMs: 25_000,
});
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
