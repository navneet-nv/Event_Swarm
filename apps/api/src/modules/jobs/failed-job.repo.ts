import type { ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { FailedJobModel, type FailedJobDoc } from './failed-job.model.ts';

type Failure = Pick<FailedJobDoc, 'name' | 'data' | 'problem'>;

export async function put(organizationId: string, jobId: string, failure: Failure): Promise<void> {
  await FailedJobModel.updateOne(
    { organizationId, jobId },
    { $set: { ...failure, at: new Date() } },
    { upsert: true },
  );
}

export async function list(organizationId: string, page: Page): Promise<FailedJobDoc[]> {
  return FailedJobModel.find({
    organizationId,
    ...startingAfter<FailedJobDoc>('at', page.after, 'down'),
  })
    .sort({ at: -1, _id: -1 })
    .limit(page.limit)
    .lean<FailedJobDoc[]>();
}

export async function find(organizationId: string, id: string): Promise<FailedJobDoc | null> {
  return FailedJobModel.findOne({ organizationId, _id: id }).lean<FailedJobDoc>();
}

export async function remove(
  organizationId: string,
  id: string,
  session: ClientSession,
): Promise<boolean> {
  const { deletedCount } = await FailedJobModel.deleteOne({ organizationId, _id: id }, { session });
  return deletedCount > 0;
}
