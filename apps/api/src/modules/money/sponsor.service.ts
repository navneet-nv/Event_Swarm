import { createHash, randomBytes } from 'node:crypto';
import type { CreateSponsor, Sponsor, SponsorPage, UpdateSponsor } from '@elswarm/shared';
import type { Env } from '../../config/env.ts';
import { inTransaction } from '../../lib/db.ts';
import { changedByOthers, conflict, notFound, unauthorized } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { makeDownloadLink } from '../files/file.service.ts';
import { findById as findOrganization } from '../organizations/organization.repo.ts';
import { SponsorModel, type SponsorDoc } from './money.models.ts';
import { requireEvent, requirePicture } from './money.service.ts';

const toSponsor = (doc: SponsorDoc): Sponsor => ({
  id: doc._id.toString(),
  name: doc.name,
  stage: doc.stage,
  amountPaise: doc.amountPaise,
  contact: doc.contact,
  note: doc.note,
  promises: doc.promises,
  hasPage: doc.keyHash !== null,
  version: doc.version,
});
const PROOFS = ['jpg', 'png', 'pdf'];
async function requireProofs(organizationId: string, { promises = [] }: Partial<SponsorDoc>) {
  for (const { proofId } of promises) {
    if (proofId) await requirePicture(organizationId, proofId, PROOFS);
  }
}
async function withUniqueName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('name-taken', `There is a sponsor called “${name}” already.`);
  }
}

export async function listSponsors(org: OrgContext, eventId: string): Promise<Sponsor[]> {
  const scope = { organizationId: org.id, eventId };
  await requireEvent(scope);
  const docs = await SponsorModel.find(scope).sort({ name: 1 }).lean<SponsorDoc[]>();
  return docs.map(toSponsor);
}

const MAX_SPONSORS = 200;
export async function addSponsor(
  org: OrgContext,
  eventId: string,
  input: CreateSponsor,
): Promise<Sponsor> {
  const scope = { organizationId: org.id, eventId };
  await requireProofs(org.id, input);
  return withUniqueName(input.name, () =>
    inTransaction(async (session) => {
      await requireEvent(scope, session);
      if ((await SponsorModel.countDocuments(scope).session(session)) >= MAX_SPONSORS) {
        throw conflict('too-many-sponsors', `There can be ${MAX_SPONSORS} sponsors.`);
      }
      const [created] = await SponsorModel.create([{ ...scope, ...input }], { session });
      if (!created) throw new Error('MongoDB returned no sponsor');
      const { stage, amountPaise } = input;
      await audit.record(org, 'sponsor.added', created._id, session, { stage, amountPaise });
      return toSponsor(created.toObject());
    }),
  );
}

export async function updateSponsor(
  org: OrgContext,
  sponsorId: string,
  { version, ...input }: UpdateSponsor,
): Promise<Sponsor> {
  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<SponsorDoc>;
  await requireProofs(org.id, changes);
  const filter = { organizationId: org.id, _id: sponsorId };
  return withUniqueName(input.name ?? '', () =>
    inTransaction(async (session) => {
      const updated = await SponsorModel.findOneAndUpdate(
        { ...filter, version },
        { $set: changes, $inc: { version: 1 } },
        { session, returnDocument: 'after', runValidators: true },
      ).lean<SponsorDoc>();
      if (!updated) {
        if (await SponsorModel.exists(filter).session(session)) throw changedByOthers();
        throw notFound();
      }
      const { stage, amountPaise } = updated;
      await audit.record(org, 'sponsor.changed', sponsorId, session, { stage, amountPaise });
      return toSponsor(updated);
    }),
  );
}

export async function removeSponsor(org: OrgContext, sponsorId: string): Promise<void> {
  await inTransaction(async (session) => {
    const filter = { organizationId: org.id, _id: sponsorId };
    const doc = await SponsorModel.findOne(filter).session(session).lean<SponsorDoc>();
    if (!doc) throw notFound();
    if (doc.stage === 'paid') {
      throw conflict('sponsor-paid', 'They have paid, and records of money have to stay.');
    }
    await SponsorModel.deleteOne(filter, { session });
    await audit.record(org, 'sponsor.removed', sponsorId, session, { name: doc.name });
  });
}

// Their own page ---------------------------------------------------------------------------------

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const KEY = /^esp_([0-9a-f]{24})_[\w-]{43}$/;

async function setKey(org: OrgContext, sponsorId: string, keyHash: string | null) {
  await inTransaction(async (session) => {
    const { matchedCount } = await SponsorModel.updateOne(
      { organizationId: org.id, _id: sponsorId },
      { $set: { keyHash } },
      { session },
    );
    if (matchedCount === 0) throw notFound();
    await audit.record(org, keyHash ? 'sponsor.page_opened' : 'sponsor.page_closed', sponsorId, session); // prettier-ignore
  });
}
/** A new address each time, and the one before stops working. */
export async function openPage(org: OrgContext, sponsorId: string): Promise<{ key: string }> {
  const key = `esp_${org.id}_${randomBytes(32).toString('base64url')}`;
  await setKey(org, sponsorId, hash(key));
  return { key };
}
export const closePage = (org: OrgContext, sponsorId: string) => setKey(org, sponsorId, null);

export async function readPage(
  key: string | undefined,
  env: Pick<Env, 'LINK_SECRET'>,
): Promise<SponsorPage> {
  const [, organizationId] = KEY.exec(key ?? '') ?? [];
  const doc =
    organizationId &&
    (await SponsorModel.findOne({
      organizationId,
      keyHash: hash(key ?? ''),
    }).lean<SponsorDoc>());
  if (!doc) {
    throw unauthorized('This link is not valid any more. Ask the organisers for a new one.');
  }
  const [event, organization] = await Promise.all([
    requireEvent({ organizationId, eventId: doc.eventId.toString() }),
    findOrganization(organizationId),
  ]);
  return {
    event: event.name,
    slug: event.status === 'published' ? (event.slug ?? null) : null,
    organization: organization?.name ?? '',
    name: doc.name,
    amountPaise: doc.amountPaise,
    isPaid: doc.stage === 'paid',
    promises: doc.promises.map(({ text, dueOn, isDone, proofId }) => ({
      text,
      dueOn,
      isDone,
      proof: proofId && makeDownloadLink(env, organizationId, proofId).path,
    })),
  };
}
