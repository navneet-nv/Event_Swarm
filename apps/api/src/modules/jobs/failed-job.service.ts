import type { FailedJob, PageQuery } from '@elswarm/shared';
import { z } from 'zod';
import { isJobName, JOBS, type JobData, type JobName } from '../../jobs/jobs.ts';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { FailedJobInfo } from '../../jobs/workers.ts';
import { inTransaction } from '../../lib/db.ts';
import { notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import type { FailedJobDoc } from './failed-job.model.ts';
import * as failedJobs from './failed-job.repo.ts';

const OwnedSchema = z.looseObject({ organizationId: z.string() });

/** Keeps it for the owner. Jobs of the system have no owner; they are in the log of the server. */
export async function noteFailedJob({ id, name, data, problem }: FailedJobInfo): Promise<void> {
  const owned = OwnedSchema.safeParse(data);
  if (!owned.success) return;
  const { organizationId, ...rest } = owned.data;
  await failedJobs.put(organizationId, id, { name, problem, data: rest });
}

export async function listFailedJobs(org: OrgContext, query: PageQuery) {
  const { docs, nextCursor } = await readPage(
    query,
    (doc: FailedJobDoc) => doc.at,
    (page) => failedJobs.list(org.id, page),
  );
  const data = docs.map((doc): FailedJob => ({
    id: doc._id.toString(),
    label: isJobName(doc.name) ? JOBS[doc.name].label : doc.name,
    problem: doc.problem,
    at: doc.at.toISOString(),
  }));
  return { data, nextCursor };
}

export async function retryFailedJob(
  org: OrgContext,
  failedJobId: string,
  jobs: JobSender,
): Promise<void> {
  const found = await failedJobs.find(org.id, failedJobId);
  if (!found || !isJobName(found.name)) throw notFound();
  const data = JOBS[found.name].data.parse({
    ...found.data,
    organizationId: org.id,
  }) as JobData<JobName>;
  // First the job, then the note. The other way round a crash in between would lose it.
  await jobs.addAgain(found.name, data);
  await inTransaction(async (session) => {
    if (!(await failedJobs.remove(org.id, failedJobId, session))) return;
    await audit.record(org, 'job.retried', failedJobId, session, { job: found.name });
  });
}
