import { createHash, randomBytes } from 'node:crypto';
import {
  ACCESS_KEY_DAYS,
  MAX_ACCESS_KEYS,
  type AccessKey,
  type CreateAccessKey,
  type CreatedAccessKey,
} from '@elswarm/shared';
import { inTransaction } from '../../lib/db.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import { findRole } from '../organizations/membership.repo.ts';
import type { AccessKeyDoc } from './access-key.model.ts';
import * as keys from './access-key.repo.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const hash = (key: string) => createHash('sha256').update(key).digest('hex');
/** With the organisation in it, because no query may run without one. */
const PATTERN = /^els_([0-9a-f]{24})_[\w-]{43}$/;

const toKey = (doc: AccessKeyDoc): AccessKey => ({
  id: doc._id.toString(),
  name: doc.name,
  expiresAt: doc.expiresAt.toISOString(),
  lastUsedAt: doc.lastUsedAt?.toISOString() ?? null,
});
const scopeOf = (org: OrgContext, eventId: string) => ({
  organizationId: org.id,
  eventId,
  userId: org.userId,
});

async function requireEvent(org: OrgContext, eventId: string): Promise<void> {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
}

export async function listKeys(org: OrgContext, eventId: string): Promise<AccessKey[]> {
  await requireEvent(org, eventId);
  return (await keys.list(scopeOf(org, eventId))).map(toKey);
}

export async function createKey(
  org: OrgContext,
  eventId: string,
  { name }: CreateAccessKey,
): Promise<CreatedAccessKey> {
  await requireEvent(org, eventId);
  const scope = scopeOf(org, eventId);
  if ((await keys.list(scope)).length >= MAX_ACCESS_KEYS) {
    throw conflict('too-many-keys', `You can have ${MAX_ACCESS_KEYS} keys for an event.`);
  }
  const key = `els_${org.id}_${randomBytes(32).toString('base64url')}`;
  const created = await inTransaction(async (session) => {
    const expiresAt = new Date(Date.now() + ACCESS_KEY_DAYS * DAY_MS);
    const doc = await keys.insert({ ...scope, name, keyHash: hash(key), expiresAt }, session);
    await audit.record(org, 'access-key.created', doc._id, session, { name });
    return doc;
  });
  return { ...toKey(created), key };
}

export async function deleteKey(org: OrgContext, eventId: string, keyId: string): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await keys.remove(scopeOf(org, eventId), keyId, session))) throw notFound();
    await audit.record(org, 'access-key.deleted', keyId, session);
  });
}

/** Whoever sends this key, or null. The role is read now, so leaving an organisation ends it. */
export async function openWithKey(
  key: string,
): Promise<{ org: OrgContext; eventId: string; name: string; keyId: string } | null> {
  const [, organizationId] = PATTERN.exec(key) ?? [];
  if (!organizationId) return null;
  const found = await keys.use(organizationId, hash(key));
  if (!found) return null;
  const userId = found.userId.toString();
  const role = await findRole(organizationId, userId);
  if (!role) return null;
  return {
    org: { id: organizationId, userId, role },
    eventId: found.eventId.toString(),
    name: found.name,
    keyId: found._id.toString(),
  };
}
