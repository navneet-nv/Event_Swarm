import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

/** In the database and not only in Redis, which may lose what it knows when it restarts. */
export type FailedJobDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  jobId: string;
  name: string;
  /** Without the organizationId: that is always the one of this document. */
  data: Record<string, unknown>;
  problem: string;
  at: Date;
};

const failedJobSchema = new Schema<FailedJobDoc>({
  jobId: { type: String, required: true },
  name: { type: String, required: true },
  data: { type: Schema.Types.Mixed, required: true },
  problem: { type: String, required: true },
  at: { type: Date, required: true },
});
failedJobSchema.plugin(tenantGuard);
failedJobSchema.index({ organizationId: 1, jobId: 1 }, { unique: true });
failedJobSchema.index({ organizationId: 1, at: -1, _id: -1 });

export const FailedJobModel = model<FailedJobDoc>('FailedJob', failedJobSchema, 'failed_jobs');
