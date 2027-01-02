import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

/** Something that is wrong at the event, reported by somebody. */
export type IssueDoc = Tenant & {
  title: string;
  place: string;
  isUrgent: boolean;
  by: Types.ObjectId;
  doneBy: Types.ObjectId | null;
  doneAt: Date | null;
  createdAt: Date;
};
const issueSchema = new Schema<IssueDoc>(
  {
    eventId: reference('Event'),
    title: { type: String, required: true, immutable: true },
    place: { type: String, default: '', immutable: true },
    isUrgent: { type: Boolean, default: false, immutable: true },
    by: reference('User'),
    doneBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    doneAt: { type: Date, default: null },
  },
  { timestamps: { updatedAt: false } },
);
issueSchema.plugin(tenantGuard);
issueSchema.index({ organizationId: 1, eventId: 1, doneAt: 1, createdAt: -1 });
export const IssueModel = model<IssueDoc>('Issue', issueSchema, 'issues');

/** Somebody has said about a problem: I know, and look after it. */
export type SeenDoc = Tenant & { key: string; by: Types.ObjectId; at: Date };
const seenSchema = new Schema<SeenDoc>({
  eventId: reference('Event'),
  key: { type: String, required: true, immutable: true },
  by: reference('User'),
  at: { type: Date, required: true },
});
seenSchema.plugin(tenantGuard);
seenSchema.index({ organizationId: 1, eventId: 1, key: 1 }, { unique: true });
// By then the event is over, and a problem with the same key would be another one
seenSchema.index({ at: 1 }, { expireAfterSeconds: 14 * 24 * 60 * 60 });
export const SeenProblemModel = model<SeenDoc>('SeenProblem', seenSchema, 'seen_problems');
