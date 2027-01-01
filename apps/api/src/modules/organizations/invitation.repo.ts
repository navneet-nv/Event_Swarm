import type { Role } from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import { InvitationModel, type InvitationDoc } from './invitation.model.ts';

/** The ones that nobody used or took back. They can be past their 7 days. */
export async function listOpen(
  organizationId: string,
  session: ClientSession | null = null,
): Promise<InvitationDoc[]> {
  return InvitationModel.find({ organizationId, status: 'open' })
    .sort({ _id: -1 })
    .session(session)
    .lean<InvitationDoc[]>();
}

export async function findUsable(
  organizationId: string,
  tokenHash: string,
  now: Date,
  session: ClientSession | null = null,
): Promise<InvitationDoc | null> {
  return InvitationModel.findOne({
    organizationId,
    tokenHash,
    status: 'open',
    expiresAt: mongoose.trusted({ $gt: now }),
  })
    .session(session)
    .lean<InvitationDoc>();
}

type NewInvitation = Pick<InvitationDoc, 'email' | 'role' | 'tokenHash' | 'expiresAt'> & {
  organizationId: string;
  invitedBy: string;
};

export async function insert(
  invitation: NewInvitation,
  session: ClientSession,
): Promise<InvitationDoc> {
  const [created] = await InvitationModel.create([invitation], { session });
  if (!created) throw new Error('MongoDB returned no invitation');
  return created.toObject();
}

/** Returns false when it was closed already. */
export async function close(
  organizationId: string,
  invitationId: string,
  status: 'accepted' | 'revoked',
  session: ClientSession,
): Promise<boolean> {
  const { modifiedCount } = await InvitationModel.updateOne(
    { organizationId, _id: invitationId, status: 'open' },
    { $set: { status, closedAt: new Date() } },
    { session },
  );
  return modifiedCount === 1;
}

/** Takes back what this person invited, for these roles. */
export async function revokeFrom(
  organizationId: string,
  invitedBy: string,
  roles: Role[],
  session: ClientSession,
): Promise<void> {
  await InvitationModel.updateMany(
    { organizationId, invitedBy, status: 'open', role: mongoose.trusted({ $in: roles }) },
    { $set: { status: 'revoked', closedAt: new Date() } },
    { session },
  );
}
