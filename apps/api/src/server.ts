import { createApp } from './app.ts';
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
import { createShutdown, drain } from './lib/shutdown.ts';
import { createIdempotency } from './middleware/idempotency.ts';
import { createRateLimiter } from './middleware/rate-limit.ts';
import { createDatabaseStorage } from './modules/files/file-storage.ts';

const env = loadEnvOrExit();
const logger = createLogger(env);
const redis = await connectServicesOrExit(env, logger);
const jobs = createJobSender({ connection: redis, logger });
const runner = createRunner({
  model: createModel(env, logger),
  logger,
  dailyTokens: env.AI_DAILY_TOKENS,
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
  isReady: () => isDbReady() && redis.status === 'ready',
});
const server = createHttpServer(app);
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'api listening'));

const running = env.RUN_WORKER_IN_PROCESS ? await runJobs({ env, logger, jobs }) : null;
if (running) logger.info('worker running inside the api');

const shutdown = createShutdown({
  // The runs first: an answer that is being streamed keeps its connection open
  finishWork: () => Promise.all([runner.close().then(() => drain(server)), running?.finish()]),
  closeResources: async () => {
    await jobs.close();
    await Promise.all([closeRedis(redis), running?.disconnect(), disconnectDb()]);
  },
  logger,
  exit: (code) => process.exit(code),
  // Render kills the process after 30 s, and a job may need longer than a request
  timeoutMs: 25_000,
});
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
