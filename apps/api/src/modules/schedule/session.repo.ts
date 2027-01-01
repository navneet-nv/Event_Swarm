import mongoose, { type ClientSession, type QueryFilter, type Types } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import {
  RevisionModel,
  SessionModel,
  type RevisionDoc,
  type SessionContent,
  type SessionDoc,
  type Snapshot,
} from './schedule.models.ts';

export type Scope = { organizationId: string; eventId: string };
type Times = Pick<SessionContent, 'startsAt' | 'endsAt'>;

/** Published sessions that overlap these times. Back to back is not an overlap. */
const overlapping = (
  { startsAt, endsAt }: Times,
  exceptId: string | undefined,
): QueryFilter<SessionDoc> => ({
  status: 'published',
  startsAt: mongoose.trusted({ $lt: endsAt }),
  endsAt: mongoose.trusted({ $gt: startsAt }),
  ...(exceptId && { _id: mongoose.trusted({ $ne: new mongoose.Types.ObjectId(exceptId) }) }),
});

export async function findInRoom(
  organizationId: string,
  roomId: string,
  times: Times,
  exceptId: string | undefined,
  session: ClientSession,
): Promise<SessionDoc | null> {
  return SessionModel.findOne({ organizationId, roomId, ...overlapping(times, exceptId) })
    .session(session)
    .lean<SessionDoc>();
}

/** In any event of the organisation: nobody can be in two places at once. */
export async function findWithPeople(
  organizationId: string,
  personIds: string[],
  times: Times,
  exceptId: string | undefined,
  session: ClientSession,
): Promise<SessionDoc | null> {
  if (personIds.length === 0) return null;
  return SessionModel.findOne({
    organizationId,
    'people.personId': mongoose.trusted({ $in: personIds }),
    ...overlapping(times, exceptId),
  })
    .session(session)
    .lean<SessionDoc>();
}

export async function countWithPerson(
  organizationId: string,
  personId: string,
  session: ClientSession,
): Promise<number> {
  return SessionModel.countDocuments({ organizationId, 'people.personId': personId }).session(
    session,
  );
}

export async function countInRoom(
  organizationId: string,
  roomId: string,
  session: ClientSession,
): Promise<number> {
  return SessionModel.countDocuments({ organizationId, roomId }).session(session);
}

export async function insert(
  scope: Scope,
  values: SessionContent & { _id?: Types.ObjectId; version?: number },
  session: ClientSession,
): Promise<SessionDoc> {
  const [created] = await SessionModel.create([{ ...values, ...scope }], { session });
  if (!created) throw new Error('MongoDB returned no session');
  return created.toObject();
}

export async function find(
  { organizationId, eventId }: Scope,
  sessionId: string,
  session: ClientSession | null = null,
): Promise<SessionDoc | null> {
  return SessionModel.findOne({ organizationId, eventId, _id: sessionId })
    .session(session)
    .lean<SessionDoc>();
}

export async function findMany(
  { organizationId, eventId }: Scope,
  ids: Types.ObjectId[],
  session: ClientSession | null = null,
): Promise<SessionDoc[]> {
  return SessionModel.find({ organizationId, eventId, _id: mongoose.trusted({ $in: ids }) })
    .session(session)
    .lean<SessionDoc[]>();
}

export async function list({ organizationId, eventId }: Scope, page: Page): Promise<SessionDoc[]> {
  return SessionModel.find({
    organizationId,
    eventId,
    ...startingAfter<SessionDoc>('startsAt', page.after),
  })
    .sort({ startsAt: 1, _id: 1 })
    .limit(page.limit)
    .lean<SessionDoc[]>();
}

/** Returns null when the session is not at this version any more. */
export async function update(
  { organizationId, eventId }: Scope,
  sessionId: string,
  version: number,
  changes: Partial<SessionContent>,
  session: ClientSession,
): Promise<SessionDoc | null> {
  return SessionModel.findOneAndUpdate(
    { organizationId, eventId, _id: sessionId, version },
    { $set: changes, $inc: { version: 1 } },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<SessionDoc>();
}

export async function remove(
  { organizationId, eventId }: Scope,
  ids: Types.ObjectId[],
  session: ClientSession,
): Promise<void> {
  await SessionModel.deleteMany(
    { organizationId, eventId, _id: mongoose.trusted({ $in: ids }) },
    { session },
  );
}

/** For an event that is deleted as a whole. */
export async function removeAll(
  { organizationId, eventId }: Scope,
  session: ClientSession,
): Promise<void> {
  await SessionModel.deleteMany({ organizationId, eventId }, { session });
  await RevisionModel.deleteMany({ organizationId, eventId }, { session });
}

export const toSnapshot = (doc: SessionDoc): Snapshot => ({
  title: doc.title,
  roomId: doc.roomId,
  startsAt: doc.startsAt,
  endsAt: doc.endsAt,
  status: doc.status,
  people: doc.people.map(({ personId, part }) => ({ personId, part })),
  audience: doc.audience,
  version: doc.version,
});

type NewRevision = Scope & { number: number; by: string; restoredFrom?: number } & Pick<
    RevisionDoc,
    'changes'
  >;
export async function insertRevision(revision: NewRevision, session: ClientSession): Promise<void> {
  await RevisionModel.create([{ ...revision, at: new Date() }], { session });
}

export async function listRevisions(
  { organizationId, eventId }: Scope,
  page: Page,
): Promise<RevisionDoc[]> {
  return RevisionModel.find({
    organizationId,
    eventId,
    ...startingAfter<RevisionDoc>('at', page.after, 'down'),
  })
    .sort({ at: -1, _id: -1 })
    .limit(page.limit)
    .lean<RevisionDoc[]>();
}

/** Everything that happened after this version, oldest first. */
export async function revisionsAfter(
  { organizationId, eventId }: Scope,
  number: number,
  session: ClientSession | null = null,
): Promise<RevisionDoc[]> {
  return RevisionModel.find({ organizationId, eventId, number: mongoose.trusted({ $gt: number }) })
    .sort({ number: 1 })
    .session(session)
    .lean<RevisionDoc[]>();
}

/** Every session of an event. An import compares its rows with them. */
export async function listAll({ organizationId, eventId }: Scope): Promise<SessionDoc[]> {
  return SessionModel.find({ organizationId, eventId }).lean<SessionDoc[]>();
}

/** Which of these people are in a session, as IDs. */
export async function whoIsIn(
  organizationId: string,
  personIds: string[],
  session: ClientSession,
): Promise<string[]> {
  const found = await SessionModel.distinct('people.personId', {
    organizationId,
    'people.personId': mongoose.trusted({ $in: personIds }),
  }).session(session);
  return found.map(String);
}
