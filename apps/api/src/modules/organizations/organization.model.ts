import { ROLES, type Role } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';

export type OrganizationDoc = {
  _id: Types.ObjectId;
  name: string;
  /** Counts up with every change to who belongs here. See lockMembers in organization.repo.ts. */
  memberChanges: number;
  createdAt: Date;
};

export const OrganizationModel = model<OrganizationDoc>(
  'Organization',
  new Schema<OrganizationDoc>(
    {
      name: { type: String, required: true, maxlength: 200 },
      memberChanges: { type: Number, default: 0 },
    },
    { timestamps: { updatedAt: false }, strict: 'throw' },
  ),
  'organizations',
);

export type MembershipDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  userId: Types.ObjectId;
  role: Role;
  version: number;
  createdAt: Date;
};

const membershipSchema = new Schema<MembershipDoc>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      immutable: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    role: { type: String, enum: ROLES, required: true },
    version: { type: Number, default: 1 },
  },
  { timestamps: { updatedAt: false }, strict: 'throw' },
);
membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

export const MembershipModel = model<MembershipDoc>('Membership', membershipSchema, 'memberships');
