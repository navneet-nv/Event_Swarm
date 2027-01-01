import { model, Schema } from 'mongoose';
import { appendOnly } from '../../lib/append-only.ts';

/** The audit log of one day, over all organisations, in one hash. */
export type SealDoc = {
  /** The day in UTC, such as 2027-03-01. */
  _id: string;
  count: number;
  /** Includes the hash of the day before, so a day cannot be changed without all the days after it. */
  hash: string;
  previous: string;
};

const sealSchema = new Schema<SealDoc>(
  {
    _id: { type: String, required: true },
    count: { type: Number, required: true },
    hash: { type: String, required: true },
    previous: { type: String, default: '' },
  },
  { strict: 'throw', versionKey: false },
);
sealSchema.plugin(appendOnly);

export const SealModel = model<SealDoc>('AuditSeal', sealSchema, 'audit_seals');
