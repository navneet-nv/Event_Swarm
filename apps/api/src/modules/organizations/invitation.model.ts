import { ROLES, type Role } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type InvitationDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  email: string;
  role: Role;
  /** SHA-256 of the secret in the link. The link itself is shown once and never stored. */
  tokenHash: string;
  invitedBy: Types.ObjectId;
  status: 'open' | 'accepted' | 'revoked';
  expiresAt: Date;
  closedAt?: Date;
  createdAt: Date;
};

const invitationSchema = new Schema<InvitationDoc>(
  {
    email: { type: String, required: true, immutable: true },
    role: { type: String, enum: ROLES, required: true, immutable: true },
    tokenHash: { type: String, required: true, immutable: true, unique: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    status: { type: String, enum: ['open', 'accepted', 'revoked'], default: 'open' },
    expiresAt: { type: Date, required: true },
    closedAt: Date,
  },
  { timestamps: { updatedAt: false } },
);
invitationSchema.plugin(tenantGuard);
// One open invitation per address: a new one replaces the one before
invitationSchema.index(
  { organizationId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } },
);

export const InvitationModel = model<InvitationDoc>('Invitation', invitationSchema, 'invitations');
