import type { CreateOrganization, Organization, Role } from '@elswarm/shared';
import { inTransaction } from '../../lib/db.ts';
import { notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as memberships from './membership.repo.ts';
import type { OrganizationDoc } from './organization.model.ts';
import * as organizations from './organization.repo.ts';

export const toOrganization = (doc: OrganizationDoc, role: Role): Organization => ({
  id: doc._id.toString(),
  name: doc.name,
  role,
  createdAt: doc.createdAt.toISOString(),
});

/** The organisation and its first owner appear together, so there is never one without an owner. */
export async function createOrganization(
  userId: string,
  input: CreateOrganization,
): Promise<Organization> {
  return inTransaction(async (session) => {
    const created = await organizations.insert(input.name, session);
    const organizationId = created._id.toString();
    await memberships.insert({ organizationId, userId, role: 'owner' }, session);
    await audit.append(
      { organizationId, actor: userId, action: 'organization.created', subjectId: organizationId },
      session,
    );
    return toOrganization(created, 'owner');
  });
}

export async function listOrganizations(userId: string): Promise<Organization[]> {
  const mine = await memberships.listForUser(userId);
  const found = await organizations.findMany(mine.map((m) => m.organizationId));
  const byId = new Map(found.map((doc) => [doc._id.toString(), doc]));
  return mine.flatMap(({ organizationId, role }) => {
    const doc = byId.get(organizationId.toString());
    return doc ? [toOrganization(doc, role)] : [];
  });
}

export async function getOrganization(org: OrgContext): Promise<Organization> {
  const doc = await organizations.findById(org.id);
  if (!doc) throw notFound();
  return toOrganization(doc, org.role);
}
