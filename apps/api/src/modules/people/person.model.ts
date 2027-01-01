import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type PersonDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  name: string;
  email: string | null;
  phone: string | null;
  /** Name and address in small letters, for searching. */
  searchText: string;
  /** Counts up with every booking. See lockPeople in person.repo.ts. */
  bookings: number;
  version: number;
  createdAt: Date;
};

const personSchema = new Schema<PersonDoc>(
  {
    name: { type: String, required: true },
    email: { type: String, default: null },
    phone: { type: String, default: null },
    searchText: { type: String, required: true },
    bookings: { type: Number, default: 0 },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
personSchema.plugin(tenantGuard);
personSchema.index({ organizationId: 1, createdAt: 1, _id: 1 });
// One person per address. Many may have none.
personSchema.index(
  { organizationId: 1, email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } },
);

export const PersonModel = model<PersonDoc>('Person', personSchema, 'people');
