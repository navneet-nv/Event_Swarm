import { createHash, randomBytes } from 'node:crypto';
import {
  INVITATION_DAYS,
  MAX_MEMBERS,
  mayGrant,
  type CreatedInvitation,
  type CreateInvitation,
  type Invitation,
  type InvitationPreview,
  type Organization,
} from '@elswarm/shared';
import type { AuthProvider, AuthUser } from '../../auth/auth-provider.ts';
import { inTransaction } from '../../lib/db.ts';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as users from '../users/user.repo.ts';
import type { InvitationDoc } from './invitation.model.ts';
import * as invitations from './invitation.repo.ts';
import { changeMembers, requireManager } from './member.service.ts';
import * as memberships from './membership.repo.ts';
import * as organizations from './organization.repo.ts';
import { toOrganization } from './organization.service.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

const toInvitation = (doc: InvitationDoc): Invitation => ({
  id: doc._id.toString(),
  email: doc.email,
  role: doc.role,
  expiresAt: doc.expiresAt.toISOString(),
  isExpired: doc.expiresAt.getTime() <= Date.now(),
});

export async function listInvitations(org: OrgContext): Promise<Invitation[]> {
  return (await invitations.listOpen(org.id)).map(toInvitation);
}

export async function createInvitation(
  org: OrgContext,
  { email, role }: CreateInvitation,
): Promise<CreatedInvitation> {
  const secret = randomBytes(32).toString('base64url');
  const created = await changeMembers(org, async (actor, session) => {
    requireManager(actor);
    if (!mayGrant(actor, role)) throw forbidden('Only an owner can invite another owner.');

    const members = await memberships.listForOrganization(org.id, session);
    const accounts = await users.findMany(members.map(({ userId }) => userId));
    if (accounts.some((account) => account.email.toLowerCase() === email)) {
      throw conflict('already-member', `${email} is in this organisation already.`);
    }
    const open = await invitations.listOpen(org.id, session);
    const earlier = open.find((invitation) => invitation.email === email);
    if (earlier) {
      await invitations.close(org.id, earlier._id.toString(), 'revoked', session);
    } else if (members.length + open.length >= MAX_MEMBERS) {
      throw conflict(
        'organisation-full',
        `An organisation can have ${MAX_MEMBERS} members and open invitations together.`,
      );
    }

    const invitation = await invitations.insert(
      {
        organizationId: org.id,
        email,
        role,
        tokenHash: hash(secret),
        invitedBy: org.userId,
        expiresAt: new Date(Date.now() + INVITATION_DAYS * DAY_MS),
      },
      session,
    );
    await audit.append(
      {
        organizationId: org.id,
        actor: org.userId,
        action: 'invitation.created',
        subjectId: invitation._id.toString(),
        details: { role },
      },
      session,
    );
    return invitation;
  });
  return { ...toInvitation(created), token: `${org.id}.${secret}` };
}

export async function revokeInvitation(org: OrgContext, invitationId: string): Promise<void> {
  await changeMembers(org, async (actor, session) => {
    requireManager(actor);
    if (!(await invitations.close(org.id, invitationId, 'revoked', session))) throw notFound();
    await audit.append(
      {
        organizationId: org.id,
        actor: org.userId,
        action: 'invitation.revoked',
        subjectId: invitationId,
      },
      session,
    );
  });
}

// One message for wrong, used, old and taken back: a stranger learns nothing from the difference
const notUsable = () => notFound('This invitation is not valid any more. Ask for a new one.');

/** Finds the invitation, and refuses anybody who has not proved that the address is theirs. */
async function open(auth: Emails, user: AuthUser, token: string) {
  const [organizationId = '', secret = ''] = token.split('.');
  const tokenHash = hash(secret);
  const invitation = await invitations.findUsable(organizationId, tokenHash, new Date());
  if (!invitation) throw notUsable();
  const emails = await auth.fetchVerifiedEmails(user.clerkUserId);
  if (!emails.includes(invitation.email)) {
    throw new AppError({
      status: 403,
      code: 'other-address',
      title: 'Forbidden',
      detail: 'This invitation was made for another email address. Sign in with that address.',
    });
  }
  return { organizationId, tokenHash, role: invitation.role };
}
type Emails = Pick<AuthProvider, 'fetchVerifiedEmails'>;

export async function previewInvitation(
  auth: Emails,
  user: AuthUser,
  token: string,
): Promise<InvitationPreview> {
  const { organizationId, role } = await open(auth, user, token);
  const organization = await organizations.findById(organizationId);
  if (!organization) throw notUsable();
  return { organizationId, organizationName: organization.name, role };
}

export async function acceptInvitation(
  auth: Emails,
  user: AuthUser,
  token: string,
): Promise<Organization> {
  // Clerk is asked before the transaction, which can run more than once and must stay short
  const { organizationId, tokenHash } = await open(auth, user, token);
  return inTransaction(async (session) => {
    const organization = await organizations.lockMembers(organizationId, session);
    // Looked up again behind the lock: it may have been used or taken back in the meantime
    const invitation = await invitations.findUsable(organizationId, tokenHash, new Date(), session);
    if (!organization || !invitation) throw notUsable();
    if (await memberships.find(organizationId, user.id, session)) {
      throw conflict('already-member', 'You are in this organisation already.');
    }
    const { role } = invitation;
    await invitations.close(organizationId, invitation._id.toString(), 'accepted', session);
    await memberships.insert({ organizationId, userId: user.id, role }, session);
    await audit.append(
      {
        organizationId,
        actor: user.id,
        action: 'member.joined',
        subjectId: user.id,
        details: { role, invitationId: invitation._id.toString() },
      },
      session,
    );
    return toOrganization(organization, role);
  });
}
