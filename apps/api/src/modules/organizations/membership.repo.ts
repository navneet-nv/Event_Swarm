import type { Role } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { MembershipModel, type MembershipDoc } from './organization.model.ts';

/** The role somebody has in an organisation right now, or null for a stranger. */
export async function findRole(
  organizationId: string,
  userId: string,
  session: ClientSession | null = null,
): Promise<Role | null> {
  return (await find(organizationId, userId, session))?.role ?? null;
}

export async function find(
  organizationId: string,
  userId: string,
  session: ClientSession | null = null,
): Promise<MembershipDoc | null> {
  return MembershipModel.findOne({ organizationId, userId }).session(session).lean<MembershipDoc>();
}

export async function listForUser(userId: string): Promise<MembershipDoc[]> {
  return MembershipModel.find({ userId }).sort({ _id: 1 }).limit(200).lean<MembershipDoc[]>();
}

/** All of them. MAX_MEMBERS keeps this short. */
export async function listForOrganization(
  organizationId: string,
  session: ClientSession | null = null,
): Promise<MembershipDoc[]> {
  return MembershipModel.find({ organizationId })
    .sort({ _id: 1 })
    .session(session)
    .lean<MembershipDoc[]>();
}

export async function countOwners(organizationId: string, session: ClientSession): Promise<number> {
  return MembershipModel.countDocuments({ organizationId, role: 'owner' }).session(session);
}

export async function insert(
  membership: { organizationId: string; userId: string; role: Role },
  session: ClientSession,
): Promise<void> {
  await MembershipModel.create([membership], { session });
}

/** Returns null when the membership is not at this version any more. */
export async function updateRole(
  organizationId: string,
  userId: string,
  { role, version }: { role: Role; version: number },
  session: ClientSession,
): Promise<MembershipDoc | null> {
  return MembershipModel.findOneAndUpdate(
    { organizationId, userId, version },
    { $set: { role }, $inc: { version: 1 } },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<MembershipDoc>();
}

export async function remove(
  organizationId: string,
  userId: string,
  session: ClientSession,
): Promise<void> {
  await MembershipModel.deleteOne({ organizationId, userId }, { session });
}
