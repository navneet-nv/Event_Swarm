import type { DeliveryStatus } from '@elswarm/shared';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import {
  CampaignModel,
  DELIVERY_STATUSES,
  DeliveryModel,
  type CampaignDoc,
  type DeliveryDoc,
} from './campaign.models.ts';

export type Scope = { organizationId: string; campaignId: string };

type NewCampaign = { organizationId: string; eventId: string; by: string } & Pick<
  CampaignDoc,
  'subject' | 'text'
>;
export async function insert(values: NewCampaign, session: ClientSession): Promise<CampaignDoc> {
  const [created] = await CampaignModel.create([{ ...values, touchedAt: new Date() }], { session });
  if (!created) throw new Error('MongoDB returned no campaign');
  return created.toObject();
}

type NewDelivery = Pick<DeliveryDoc, 'personId' | 'name' | 'address' | 'status' | 'problem'>;
export async function insertDeliveries(
  scope: Scope,
  list: NewDelivery[],
  session: ClientSession,
): Promise<void> {
  await DeliveryModel.insertMany(
    list.map((delivery) => ({ ...delivery, ...scope })),
    { session },
  );
}

export async function find({ organizationId, campaignId }: Scope): Promise<CampaignDoc | null> {
  return CampaignModel.findOne({ organizationId, _id: campaignId }).lean<CampaignDoc>();
}

/** Campaigns that should be on their way, but that no worker has looked after since then. */
export async function listSilent(organizationId: string, since: Date): Promise<CampaignDoc[]> {
  const touchedAt = mongoose.trusted({ $lt: since });
  return CampaignModel.find({ organizationId, status: 'sending', touchedAt })
    .limit(100)
    .lean<CampaignDoc[]>();
}

export async function touch({ organizationId, campaignId }: Scope): Promise<void> {
  await CampaignModel.updateOne(
    { organizationId, _id: campaignId },
    { $set: { touchedAt: new Date() } },
  );
}

/** True for the one who ended it. */
export async function end(
  { organizationId, campaignId }: Scope,
  status: 'finished' | 'stopped',
  session: ClientSession,
): Promise<boolean> {
  const { modifiedCount } = await CampaignModel.updateOne(
    { organizationId, _id: campaignId, status: 'sending' },
    { $set: { status } },
    { session },
  );
  return modifiedCount > 0;
}

/**
 * Takes the next one that waits. Saved before the service is asked: if we die after this, the next
 * worker sees that it may have gone out.
 */
export async function claim(scope: Scope): Promise<DeliveryDoc | null> {
  const now = new Date();
  return DeliveryModel.findOneAndUpdate(
    { ...scope, status: 'pending', notBefore: mongoose.trusted({ $lte: now }) },
    { $set: { status: 'attempting', attemptedAt: now }, $inc: { attempts: 1 } },
    { sort: { notBefore: 1, _id: 1 }, returnDocument: 'after' },
  ).lean<DeliveryDoc>();
}

type Outcome = { status: DeliveryStatus } & Partial<
  Pick<DeliveryDoc, 'providerId' | 'problem' | 'notBefore'>
>;
export async function settle(
  { _id, organizationId, attempts }: DeliveryDoc,
  outcome: Outcome,
): Promise<void> {
  const doneAt = outcome.status === 'pending' ? null : new Date();
  await DeliveryModel.updateOne(
    { organizationId, _id, status: 'attempting', attempts },
    { $set: { ...outcome, doneAt } },
  );
}

/** What a worker had in its hands when it died. */
export async function giveUpAttempts(scope: Scope, startedBefore: Date): Promise<void> {
  await DeliveryModel.updateMany(
    { ...scope, status: 'attempting', attemptedAt: mongoose.trusted({ $lt: startedBefore }) },
    { $set: { status: 'unknown', doneAt: new Date(), problem: 'We cannot know if it arrived.' } },
  );
}

export async function cancelPending(scope: Scope, session: ClientSession): Promise<void> {
  await DeliveryModel.updateMany(
    { ...scope, status: 'pending' },
    { $set: { status: 'cancelled', doneAt: new Date() } },
    { session },
  );
}

export type Counts = Record<DeliveryStatus, number>;
export async function count(
  { organizationId, campaignId }: Scope,
  session: ClientSession | null = null,
): Promise<Counts> {
  const id = (text: string) => new mongoose.Types.ObjectId(text);
  const rows = await DeliveryModel.aggregate<{ _id: DeliveryStatus; count: number }>([
    { $match: { organizationId: id(organizationId), campaignId: id(campaignId) } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]).session(session);
  const found = new Map(rows.map((row) => [row._id, row.count]));
  return Object.fromEntries(
    DELIVERY_STATUSES.map((status) => [status, found.get(status) ?? 0]),
  ) as Counts;
}

export async function nextTime(scope: Scope): Promise<Date | null> {
  const next = await DeliveryModel.findOne({ ...scope, status: 'pending' })
    .sort({ notBefore: 1 })
    .lean<DeliveryDoc & { _id: Types.ObjectId }>();
  return next?.notBefore ?? null;
}

/** Which of these people are in a campaign, as IDs. */
export async function whoGotSomething(
  organizationId: string,
  personIds: string[],
  session: ClientSession,
): Promise<string[]> {
  const found = await DeliveryModel.distinct('personId', {
    organizationId,
    personId: mongoose.trusted({ $in: personIds }),
  }).session(session);
  return found.map(String);
}

/** Newest first. */
export async function listCampaigns(
  organizationId: string,
  eventId: string,
  page: Page,
): Promise<CampaignDoc[]> {
  return CampaignModel.find({
    organizationId,
    eventId,
    ...startingAfter<CampaignDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<CampaignDoc[]>();
}

/** By name. The cursor is the place in the list, as a time. */
export async function listDeliveries(
  scope: Scope,
  status: DeliveryStatus | undefined,
  { limit, after }: Page,
): Promise<{ doc: DeliveryDoc; place: number }[]> {
  const from = after ? after.at.getTime() : 0;
  const docs = await DeliveryModel.find({ ...scope, ...(status && { status }) })
    .sort({ name: 1, _id: 1 })
    .skip(from)
    .limit(limit)
    .lean<DeliveryDoc[]>();
  return docs.map((doc, at) => ({ doc, place: from + at + 1 }));
}

/** News from the email service about one email. Returns the delivery, or null if it is none of ours. */
export async function noteNews(
  organizationId: string,
  deliveryId: string,
  news: { status: 'delivered' } | { status: 'failed'; problem: string },
): Promise<DeliveryDoc | null> {
  const from: DeliveryStatus[] = ['attempting', 'sent', 'unknown', 'delivered'];
  return DeliveryModel.findOneAndUpdate(
    { organizationId, _id: deliveryId, status: mongoose.trusted({ $in: from }) },
    { $set: { ...news, doneAt: new Date() } },
    { returnDocument: 'after' },
  ).lean<DeliveryDoc>();
}
