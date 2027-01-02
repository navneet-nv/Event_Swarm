import { loadEnvOrExit } from './config/load-env.ts';
import { createJobSender } from './jobs/job-sender.ts';
import { runJobs } from './jobs/run-jobs.ts';
import { connectServicesOrExit } from './lib/connect-services.ts';
import { disconnectDb } from './lib/db.ts';
import { createLogger } from './lib/logger.ts';
import { closeRedis } from './lib/redis.ts';
import { createReports } from './lib/reports.ts';
import { createShutdown } from './lib/shutdown.ts';

// Background jobs in a process of their own. With RUN_WORKER_IN_PROCESS=true the API does them.
const env = loadEnvOrExit();
const reports = createReports(env);
const logger = createLogger(env, undefined, reports.report);
const redis = await connectServicesOrExit(env, logger);
const jobs = createJobSender({ connection: redis, logger });
const running = await runJobs({ env, logger, jobs });
logger.info('worker running');

const shutdown = createShutdown({
  finishWork: () => running.finish(),
  closeResources: async () => {
    await jobs.close();
    await reports.close();
    await Promise.all([closeRedis(redis), running.disconnect(), disconnectDb()]);
  },
  logger,
  exit: (code) => process.exit(code),
  // Render kills the process after 30 s. A job that is cut off here is picked up by the next worker.
  timeoutMs: 25_000,
});
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
