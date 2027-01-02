import { randomUUID } from 'node:crypto';
import { UnrecoverableError, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { AppError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import { withTrace } from '../lib/trace.ts';
import { DEFAULT_PREFIX, retryDelay } from './job-sender.ts';
import { isJobName, JOBS, QUEUE_NAMES, QUEUES, type JobData, type JobName } from './jobs.ts';

export type Processors = { [Name in JobName]: (data: JobData<Name>) => Promise<unknown> };
export type FailedJobInfo = { id: string; name: string; data: unknown; problem: string };

type Options = {
  connection: ConnectionOptions;
  logger: Logger;
  processors: Processors;
  /** Called when a job failed for the last time. */
  onFailed: (job: FailedJobInfo) => Promise<void>;
  prefix?: string;
  /** Tests cannot wait as long as the real thing. */
  times?: { retryDelay?: (attemptsMade: number) => number; lockMs?: number };
};

export type Workers = {
  /** Takes no new jobs and resolves when the running ones have finished. */
  close(): Promise<void>;
};

type Envelope = { data: unknown; requestId?: string };
/** Jobs from before the envelope are their data and nothing else. */
const envelopeOf = ({ data }: Job): Envelope => {
  const sent = data as Envelope | Record<string, unknown>;
  return 'data' in sent ? (sent as Envelope) : { data: sent };
};

const fieldsOf = (job: Job) => {
  const { requestId } = envelopeOf(job);
  return {
    job: job.name,
    jobId: job.id,
    attemptsMade: job.attemptsMade,
    ...(requestId && { requestId }),
  };
};
/** Only our own words are for the eyes of a customer. The rest is in the log, under the job ID. */
const problemOf = (error: Error) =>
  error instanceof AppError ? error.detail : 'Something broke on our side.';

export function startWorkers(options: Options): Workers {
  const { connection, logger, processors, onFailed, prefix = DEFAULT_PREFIX, times } = options;

  const run = async (job: Job) => {
    if (!isJobName(job.name)) throw new UnrecoverableError(`There is no job ${job.name}`);
    const { data: sent, requestId = randomUUID() } = envelopeOf(job);
    const data = JOBS[job.name].data.parse(sent);
    const process = processors[job.name] as (data: unknown) => Promise<unknown>;
    await withTrace({ requestId }, () => process(data));
  };

  const workers = QUEUE_NAMES.map((queue) => {
    const worker = new Worker(queue, run, {
      connection,
      prefix,
      concurrency: QUEUES[queue].atOnce,
      settings: { backoffStrategy: times?.retryDelay ?? retryDelay },
      // A worker that was killed cannot give its jobs back. After this time another one takes them.
      ...(times?.lockMs && { lockDuration: times.lockMs, stalledInterval: times.lockMs }),
      maxStalledCount: 3,
    });
    worker.on('active', (job) => logger.debug(fieldsOf(job), 'job started'));
    worker.on('completed', (job) => logger.info(fieldsOf(job), 'job finished'));
    worker.on('error', (error) => logger.error({ err: error, queue }, 'worker error'));
    worker.on('failed', (job, error) => {
      if (!job) {
        logger.error({ err: error, queue }, 'a job failed and is gone');
        return;
      }
      const isOver = job.finishedOn !== undefined;
      logger.error({ ...fieldsOf(job), err: error, isOver }, 'job failed');
      if (!isOver) return;
      const info = { id: job.id ?? '', name: job.name, data: envelopeOf(job).data };
      onFailed({ ...info, problem: problemOf(error) }).catch((err: unknown) =>
        logger.error({ ...fieldsOf(job), err }, 'could not write down a failed job'),
      );
    });
    return worker;
  });
  return {
    async close() {
      await Promise.all(workers.map((worker) => worker.close()));
    },
  };
}
