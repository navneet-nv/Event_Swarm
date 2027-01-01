import type { Role } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { MembershipModel, type MembershipDoc } from './organization.model.ts';

/** The role somebody has in an organisation right now, or null for a stranger. */
export async function findRole(organizationId: string, userId: string): Promise<Role | null> {
  const found = await MembershipModel.findOne({ organizationId, userId }, { role: 1 }).lean<
    Pick<MembershipDoc, 'role'>
  >();
  return found?.role ?? null;
}

export async function listForUser(userId: string): Promise<MembershipDoc[]> {
  return MembershipModel.find({ userId }).sort({ _id: 1 }).limit(200).lean<MembershipDoc[]>();
}

export async function insert(
  membership: { organizationId: string; userId: string; role: Role },
  session: ClientSession,
): Promise<void> {
  await MembershipModel.create([membership], { session });
}
