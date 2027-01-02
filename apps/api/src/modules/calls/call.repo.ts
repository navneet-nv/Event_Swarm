import { CALL_RESULTS, CALL_STATUSES, type CallResult, type CallStatus } from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { CallListModel, CallModel, type CallDoc, type CallListDoc } from './call.models.ts';

export type ListScope = { organizationId: string; listId: string };
export type CallScope = { organizationId: string; callId: string };

const among = (list: readonly CallStatus[]) => mongoose.trusted({ $in: [...list] });
/** Somebody's phone rings, or could ring at any moment. */
export const ACTIVE = ['dialing', 'ringing', 'talking'] as const satisfies CallStatus[];

type NewList = { organizationId: string; eventId: string; by: string } & Pick<
  CallListDoc,
  'say' | 'question' | 'language'
>;
export async function insertList(values: NewList, session: ClientSession): Promise<CallListDoc> {
  const [created] = await CallListModel.create([{ ...values, touchedAt: new Date() }], { session });
  if (!created) throw new Error('MongoDB returned no list of calls');
  return created.toObject();
}

type NewCall = Pick<CallDoc, 'personId' | 'name' | 'phone' | 'status' | 'problem'>;
export async function insertCalls(
  scope: ListScope & { eventId: string },
  list: NewCall[],
  session: ClientSession,
): Promise<void> {
  const changedAt = new Date();
  await CallModel.insertMany(
    list.map((call) => ({ ...call, ...scope, changedAt })),
    { session },
  );
}

export async function findList({ organizationId, listId }: ListScope): Promise<CallListDoc | null> {
  return CallListModel.findOne({ organizationId, _id: listId }).lean<CallListDoc>();
}
export async function find({ organizationId, callId }: CallScope): Promise<CallDoc | null> {
  return CallModel.findOne({ organizationId, _id: callId }).lean<CallDoc>();
}

export async function touch({ organizationId, listId }: ListScope): Promise<void> {
  await CallListModel.updateOne(
    { organizationId, _id: listId },
    { $set: { touchedAt: new Date() } },
  );
}
/** Lists that should be worked on, but that no worker has looked after since then. */
export async function listSilent(organizationId: string, since: Date): Promise<CallListDoc[]> {
  const touchedAt = mongoose.trusted({ $lt: since });
  return CallListModel.find({ organizationId, status: 'calling', touchedAt })
    .limit(100)
    .lean<CallListDoc[]>();
}
/** True for the one who ended it. */
export async function endList(
  { organizationId, listId }: ListScope,
  status: 'finished' | 'stopped',
  session: ClientSession,
): Promise<boolean> {
  const { modifiedCount } = await CallListModel.updateOne(
    { organizationId, _id: listId, status: 'calling' },
    { $set: { status } },
    { session },
  );
  return modifiedCount > 0;
}

/** Takes the next one that waits. Saved before the service is asked, see `claim` in campaign.repo.ts. */
export async function claim(scope: ListScope): Promise<CallDoc | null> {
  const now = new Date();
  return CallModel.findOneAndUpdate(
    { ...scope, status: 'waiting', notBefore: mongoose.trusted({ $lte: now }) },
    { $set: { status: 'dialing', changedAt: now }, $inc: { attempts: 1 } },
    { sort: { notBefore: 1, _id: 1 }, returnDocument: 'after' },
  ).lean<CallDoc>();
}

type Changes = { status: CallStatus } & Partial<
  Pick<CallDoc, 'providerId' | 'problem' | 'notBefore' | 'answeredAt' | 'endedAt'>
>;
/** Moves a call on, when it is still in one of the states `from`. null when it is not. */
export async function move(
  { organizationId, callId }: CallScope,
  from: readonly CallStatus[],
  changes: Changes,
): Promise<CallDoc | null> {
  return CallModel.findOneAndUpdate(
    { organizationId, _id: callId, status: among(from) },
    { $set: { ...changes, changedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean<CallDoc>();
}
/** Somebody may answer before the service has told us the ID of the call. */
export async function setProviderId(
  { organizationId, callId }: CallScope,
  providerId: string,
): Promise<void> {
  await CallModel.updateOne({ organizationId, _id: callId }, { $set: { providerId } });
}
export async function setResult(
  { organizationId, callId }: CallScope,
  result: CallResult,
  note: string | null,
): Promise<void> {
  await CallModel.updateOne({ organizationId, _id: callId }, { $set: { result, note } });
}

/** Calls whose end nobody told us. */
export async function giveUp(scope: ListScope, status: CallStatus, since: Date): Promise<void> {
  await CallModel.updateMany(
    { ...scope, status, changedAt: mongoose.trusted({ $lt: since }) },
    {
      $set: {
        status: 'unknown',
        problem: 'We do not know how this call ended.',
        changedAt: new Date(),
      },
    },
  );
}
export async function cancelWaiting(scope: ListScope, problem: string): Promise<void> {
  await CallModel.updateMany(
    { ...scope, status: 'waiting' },
    { $set: { status: 'cancelled', problem, changedAt: new Date() } },
  );
}
export async function listActive(scope: ListScope): Promise<CallDoc[]> {
  return CallModel.find({ ...scope, status: among(ACTIVE) }).lean<CallDoc[]>();
}

const zeros = <Name extends string>(names: readonly Name[]) =>
  Object.fromEntries(names.map((name) => [name, 0])) as Record<Name, number>;
export type Counts = {
  counts: Record<CallStatus, number>;
  results: Record<CallResult, number>;
};
export async function count(
  { organizationId, listId }: ListScope,
  session: ClientSession | null = null,
): Promise<Counts> {
  const id = (text: string) => new mongoose.Types.ObjectId(text);
  const rows = await CallModel.aggregate<{
    _id: { status: CallStatus; result: CallResult | null };
    count: number;
  }>([
    { $match: { organizationId: id(organizationId), listId: id(listId) } },
    { $group: { _id: { status: '$status', result: '$result' }, count: { $sum: 1 } } },
  ]).session(session);
  const counts = zeros(CALL_STATUSES);
  const results = zeros(CALL_RESULTS);
  for (const { _id, count: number } of rows) {
    counts[_id.status] += number;
    if (_id.result) results[_id.result] += number;
  }
  return { counts, results };
}

/** Newest first. */
export async function listLists(
  organizationId: string,
  eventId: string,
  page: Page,
): Promise<CallListDoc[]> {
  return CallListModel.find({
    organizationId,
    eventId,
    ...startingAfter<CallListDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<CallListDoc[]>();
}
/** All of them: a list has thirty people at most. */
export async function listCalls(scope: ListScope): Promise<CallDoc[]> {
  return CallModel.find({ ...scope })
    .sort({ name: 1, _id: 1 })
    .lean<CallDoc[]>();
}

/** Which of these people are in a list, as IDs. */
export async function whoWasCalled(
  organizationId: string,
  personIds: string[],
  session: ClientSession,
): Promise<string[]> {
  const found = await CallModel.distinct('personId', {
    organizationId,
    personId: mongoose.trusted({ $in: personIds }),
  }).session(session);
  return found.map(String);
}
