import { createEmbedder } from '../agents/embedder.ts';
import type { Env } from '../config/env.ts';
import { createEmailSender } from '../email/index.ts';
import type { Logger } from '../lib/logger.ts';
import { closeRedis, createWorkerRedis } from '../lib/redis.ts';
import { createDatabaseStorage } from '../modules/files/file-storage.ts';
import { createClamScanner, type VirusScanner } from '../modules/files/virus-scanner.ts';
import { createCallLinks } from '../modules/calls/call-links.ts';
import { createMailLinks } from '../modules/messages/mail-links.ts';
import { noteFailedJob } from '../modules/jobs/failed-job.service.ts';
import { createPhone } from '../phone/index.ts';
import { createPayments } from '../payments/index.ts';
import type { JobSender } from './job-sender.ts';
import { createProcessors } from './processors.ts';
import { startWorkers } from './workers.ts';

export type RunningJobs = {
  /** Takes no new jobs and resolves when the running ones have finished. */
  finish(): Promise<void>;
  disconnect(): Promise<void>;
};

type Options = { env: Env; logger: Logger; jobs: JobSender };

/** null = no scanner is connected. Files then say that they were not scanned. */
function scannerOf({ CLAMAV_ADDRESS }: Env): VirusScanner | null {
  if (!CLAMAV_ADDRESS) return null;
  const [host = '', port] = CLAMAV_ADDRESS.split(':');
  return createClamScanner({ host, port: Number(port) });
}

/** Does the background work in this process: in the worker, or on a small setup in the API. */
export async function runJobs({ env, logger, jobs }: Options): Promise<RunningJobs> {
  const connection = createWorkerRedis(env.REDIS_URL, logger);
  const workers = startWorkers({
    connection,
    logger,
    processors: createProcessors({
      jobs,
      logger,
      email: createEmailSender(env),
      files: createDatabaseStorage(),
      scan: scannerOf(env),
      embed: createEmbedder(env),
      links: createMailLinks(env),
      phone: createPhone(env),
      callLinks: createCallLinks(env),
      payments: createPayments(env),
    }),
    onFailed: noteFailedJob,
  });
  await jobs.schedule('housekeeping', { every: 60_000 });
  // Half past midnight in UTC, when the day that it seals is over
  await jobs.schedule('audit.seal', { pattern: '30 0 * * *' });
  return { finish: () => workers.close(), disconnect: () => closeRedis(connection) };
}
