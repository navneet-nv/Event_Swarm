import type { Env } from '../config/env.ts';
import { createEmailSender } from '../email/index.ts';
import type { Logger } from '../lib/logger.ts';
import { closeRedis, createWorkerRedis } from '../lib/redis.ts';
import { noteFailedJob } from '../modules/jobs/failed-job.service.ts';
import type { JobSender } from './job-sender.ts';
import { createProcessors } from './processors.ts';
import { startWorkers } from './workers.ts';

export type RunningJobs = {
  /** Takes no new jobs and resolves when the running ones have finished. */
  finish(): Promise<void>;
  disconnect(): Promise<void>;
};

type Options = { env: Env; logger: Logger; jobs: JobSender };

/** Does the background work in this process: in the worker, or on a small setup in the API. */
export async function runJobs({ env, logger, jobs }: Options): Promise<RunningJobs> {
  const connection = createWorkerRedis(env.REDIS_URL, logger);
  const workers = startWorkers({
    connection,
    logger,
    processors: createProcessors({ jobs, logger, email: createEmailSender(env) }),
    onFailed: noteFailedJob,
  });
  await jobs.schedule('housekeeping', { every: 60_000 });
  // Half past midnight in UTC, when the day that it seals is over
  await jobs.schedule('audit.seal', { pattern: '30 0 * * *' });
  return { finish: () => workers.close(), disconnect: () => closeRedis(connection) };
}
