import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { Logger } from '../lib/logger.ts';
import { currentTrace } from '../lib/trace.ts';
import { jobId, JOBS, QUEUE_NAMES, type JobData, type JobName, type QueueName } from './jobs.ts';

export const DEFAULT_PREFIX = 'elswarm-jobs';

const ATTEMPTS = 3;
/** 5 s, then 25 s. */
export const retryDelay = (attemptsMade: number): number => 5000 * 5 ** (attemptsMade - 1);

/** With the request that asked for it, so that both can be found together in the log. */
const traced = (data: unknown) => ({ data, requestId: currentTrace()?.requestId });

const DEFAULT_OPTIONS: JobsOptions = {
  attempts: ATTEMPTS,
  backoff: { type: 'custom' },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

export type JobSender = {
  /** Does nothing when the same work is already asked for. */
  add<Name extends JobName>(name: Name, data: JobData<Name>, delayMs?: number): Promise<void>;
  /**
   * For work that is written down in the database as well. If Redis is away at this moment, that is
   * no reason to tell somebody that their click did not work: housekeeping asks for it again.
   */
  addOrLater<Name extends JobName>(name: Name, data: JobData<Name>): Promise<void>;
  /** Forgets how it went, so that the same work can be asked for again. */
  addAgain<Name extends JobName>(name: Name, data: JobData<Name>): Promise<void>;
  /** At fixed times. Every process may call this: there is one schedule for each job. */
  schedule(name: JobName, times: { every: number } | { pattern: string }): Promise<void>;
  close(): Promise<void>;
};

type Options = { connection: ConnectionOptions; logger: Logger; prefix?: string };

/** The side that asks for work. The side that does it is in workers.ts. */
export function createJobSender({
  connection,
  logger,
  prefix = DEFAULT_PREFIX,
}: Options): JobSender {
  const queues = Object.fromEntries(
    QUEUE_NAMES.map((name) => {
      const queue = new Queue(name, { connection, prefix, defaultJobOptions: DEFAULT_OPTIONS });
      queue.on('error', (error) => logger.error({ err: error, queue: name }, 'queue error'));
      return [name, queue];
    }),
  ) as Record<QueueName, Queue>;
  const queueOf = (name: JobName) => queues[JOBS[name].queue];

  return {
    async add(name, data, delayMs = 0) {
      await queueOf(name).add(name, traced(data), { jobId: jobId(name, data), delay: delayMs });
    },
    async addOrLater(name, data) {
      const id = jobId(name, data);
      try {
        await queueOf(name).add(name, traced(data), { jobId: id });
      } catch (error) {
        logger.error({ err: error, jobId: id }, 'could not ask for a job, it will come later');
      }
    },
    async addAgain(name, data) {
      const id = jobId(name, data);
      // A job that runs at this moment cannot be removed. Then it stays, and that is right.
      await queueOf(name).remove(id);
      await queueOf(name).add(name, traced(data), { jobId: id });
    },
    async schedule(name, times) {
      // The next one comes anyway, so a failed one is not tried again
      const opts = { attempts: 1, removeOnComplete: 10, removeOnFail: 100 };
      await queueOf(name).upsertJobScheduler(name, times, { name, data: { data: {} }, opts });
    },
    async close() {
      await Promise.all(Object.values(queues).map((queue) => queue.close()));
    },
  };
}
