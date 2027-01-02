import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type AccessKeyDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  /** It can do what this person can, and never more. */
  userId: Types.ObjectId;
  name: string;
  /** SHA-256. The key itself is shown once and never stored. */
  keyHash: string;
  expiresAt: Date;
  lastUsedAt: Date | null;
  createdAt: Date;
};

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
const accessKeySchema = new Schema<AccessKeyDoc>(
  {
    eventId: reference('Event'),
    userId: reference('User'),
    name: { type: String, required: true, immutable: true },
    keyHash: { type: String, required: true, immutable: true, unique: true },
    expiresAt: { type: Date, required: true, immutable: true },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: { updatedAt: false } },
);
accessKeySchema.plugin(tenantGuard);
accessKeySchema.index({ organizationId: 1, eventId: 1, userId: 1, _id: 1 });
accessKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AccessKeyModel = model<AccessKeyDoc>('AccessKey', accessKeySchema, 'access_keys');
