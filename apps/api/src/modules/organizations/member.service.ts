import { can, mayGrant, ROLES, type Member, type Role, type UpdateMember } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { changedByOthers, conflict, forbidden, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as users from '../users/user.repo.ts';
import * as invitations from './invitation.repo.ts';
import * as memberships from './membership.repo.ts';
import type { MembershipDoc } from './organization.model.ts';
import * as organizations from './organization.repo.ts';

/**
 * Runs a change to who belongs to the organisation, one at a time. The role of the person who asks
 * is read again inside: they may have lost it since the request came in.
 */
export async function changeMembers<T>(
  org: OrgContext,
  work: (actor: Role, session: ClientSession) => Promise<T>,
): Promise<T> {
  return inTransaction(async (session) => {
    await organizations.lockMembers(org.id, session);
    const actor = await memberships.findRole(org.id, org.userId, session);
    if (!actor) throw notFound();
    return work(actor, session);
  });
}

/** For the routes that need it. Leaving and accepting do not. */
export function requireManager(actor: Role): void {
  if (!can(actor, 'members:manage')) throw forbidden();
}

const ownersOnly = () => forbidden('Only an owner can make, change or remove an owner.');

async function requireAnOwner(org: OrgContext, session: ClientSession): Promise<void> {
  if ((await memberships.countOwners(org.id, session)) > 0) return;
  throw conflict(
    'last-owner',
    'An organisation always needs an owner. Make somebody else an owner first.',
  );
}

/** Whoever loses the right to give a role must not keep open invitations for it. */
async function revokeBeyond(
  org: OrgContext,
  userId: string,
  role: Role | null,
  session: ClientSession,
): Promise<void> {
  const lost = ROLES.filter((given) => !role || !mayGrant(role, given));
  await invitations.revokeFrom(org.id, userId, lost, session);
}

export async function listMembers(org: OrgContext): Promise<Member[]> {
  const docs = await memberships.listForOrganization(org.id);
  const found = await users.findMany(docs.map(({ userId }) => userId));
  const byId = new Map(found.map((user) => [user._id.toString(), user]));
  return docs.map((doc) => toMember(doc, byId.get(doc.userId.toString())));
}

function toMember(
  doc: MembershipDoc,
  user: { name: string; email: string } | null | undefined,
): Member {
  return {
    userId: doc.userId.toString(),
    name: user?.name ?? 'Deleted account',
    email: user?.email ?? '',
    role: doc.role,
    version: doc.version,
    joinedAt: doc.createdAt.toISOString(),
  };
}

export async function updateMember(
  org: OrgContext,
  userId: string,
  input: UpdateMember,
): Promise<Member> {
  const after = await changeMembers(org, async (actor, session) => {
    requireManager(actor);
    const before = await memberships.find(org.id, userId, session);
    if (!before) throw notFound();
    if (!mayGrant(actor, before.role) || !mayGrant(actor, input.role)) throw ownersOnly();
    const updated = await memberships.updateRole(org.id, userId, input, session);
    if (!updated) throw changedByOthers();
    await requireAnOwner(org, session);
    await revokeBeyond(org, userId, input.role, session);
    await audit.append(
      {
        organizationId: org.id,
        actor: org.userId,
        action: 'member.role-changed',
        subjectId: userId,
        details: { from: before.role, to: input.role },
      },
      session,
    );
    return updated;
  });
  return toMember(after, await users.findById(userId));
}

async function takeOut(
  org: OrgContext,
  userId: string,
  action: 'member.removed' | 'member.left',
  session: ClientSession,
): Promise<void> {
  await memberships.remove(org.id, userId, session);
  await requireAnOwner(org, session);
  await revokeBeyond(org, userId, null, session);
  await audit.append(
    { organizationId: org.id, actor: org.userId, action, subjectId: userId },
    session,
  );
}

export async function removeMember(org: OrgContext, userId: string): Promise<void> {
  await changeMembers(org, async (actor, session) => {
    requireManager(actor);
    const member = await memberships.find(org.id, userId, session);
    if (!member) throw notFound();
    if (!mayGrant(actor, member.role)) throw ownersOnly();
    await takeOut(org, userId, 'member.removed', session);
  });
}

export async function leave(org: OrgContext): Promise<void> {
  await changeMembers(org, (_actor, session) => takeOut(org, org.userId, 'member.left', session));
}
