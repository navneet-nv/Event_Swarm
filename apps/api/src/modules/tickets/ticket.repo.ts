import { randomBytes } from 'node:crypto';
import type { Question, RegistrationStatus } from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { EventModel } from '../events/event.models.ts';
import {
  FormModel,
  LIVE,
  RegistrationModel,
  TicketCodeModel,
  TicketTypeModel,
  type RegistrationDoc,
  type TicketTypeDoc,
} from './ticket.models.ts';

export type Scope = { organizationId: string; eventId: string };
type Key = Pick<RegistrationDoc, '_id' | 'organizationId'>;
const among = (list: readonly RegistrationStatus[]) => mongoose.trusted({ $in: [...list] });

// Kinds of tickets -------------------------------------------------------------------------------

type TypeValues = Pick<
  TicketTypeDoc,
  'name' | 'description' | 'limit' | 'isOpen' | 'closesAt' | 'pricePaise'
>;
export async function insertType(
  scope: Scope,
  values: TypeValues,
  session: ClientSession,
): Promise<TicketTypeDoc> {
  const [created] = await TicketTypeModel.create([{ ...values, ...scope }], { session });
  if (!created) throw new Error('MongoDB returned no kind of ticket');
  return created.toObject();
}
export async function listTypes(
  scope: Scope,
  session: ClientSession | null = null,
): Promise<TicketTypeDoc[]> {
  return TicketTypeModel.find({ ...scope })
    .sort({ _id: 1 })
    .session(session)
    .lean<TicketTypeDoc[]>();
}
export async function findType(
  { organizationId, eventId }: Scope,
  id: string,
  session: ClientSession | null = null,
): Promise<TicketTypeDoc | null> {
  return TicketTypeModel.findOne({ organizationId, eventId, _id: id })
    .session(session)
    .lean<TicketTypeDoc>();
}
/** null when it is not at this version any more. */
export async function updateType(
  { organizationId, eventId }: Scope,
  id: string,
  version: number,
  changes: Partial<TypeValues>,
  session: ClientSession,
): Promise<TicketTypeDoc | null> {
  return TicketTypeModel.findOneAndUpdate(
    { organizationId, eventId, _id: id, version },
    { $set: changes, $inc: { version: 1 } },
    { session, returnDocument: 'after' },
  ).lean<TicketTypeDoc>();
}
export async function removeType(scope: Scope, id: string, session: ClientSession): Promise<void> {
  await TicketTypeModel.deleteOne({ ...scope, _id: id }, { session });
}

/**
 * Takes one place, if there is one. Comparing and counting is one step in the database, so two people
 * cannot both get the last one. `isForced` is for organisers, who may let in more people than planned.
 */
export async function takePlace(
  { organizationId, eventId }: Scope,
  id: string,
  session: ClientSession,
  isForced = false,
): Promise<boolean> {
  const isFree = { $or: [{ $eq: ['$limit', null] }, { $lt: ['$taken', '$limit'] }] };
  const { modifiedCount } = await TicketTypeModel.updateOne(
    { organizationId, eventId, _id: id, ...(!isForced && { $expr: mongoose.trusted(isFree) }) },
    { $inc: { taken: 1 } },
    { session },
  );
  return modifiedCount > 0;
}
export async function givePlaceBack(
  { organizationId, ticketTypeId }: Pick<RegistrationDoc, 'organizationId' | 'ticketTypeId'>,
  session: ClientSession,
): Promise<void> {
  await TicketTypeModel.updateOne(
    { organizationId, _id: ticketTypeId },
    { $inc: { taken: -1 } },
    { session },
  );
}

// The form ---------------------------------------------------------------------------------------

export async function readQuestions(scope: Scope): Promise<Question[]> {
  const found = await FormModel.findOne({ ...scope }).lean<{ questions: Question[] }>();
  return found?.questions ?? [];
}
export async function saveQuestions(
  scope: Scope,
  questions: Question[],
  session: ClientSession,
): Promise<void> {
  await FormModel.updateOne({ ...scope }, { $set: { questions } }, { upsert: true, session });
}

// Registrations ----------------------------------------------------------------------------------

const searchText = ({ name, email }: Pick<RegistrationDoc, 'name' | 'email'>) =>
  `${name} ${email ?? ''}`.trim().toLowerCase();

type NewRegistration = Scope & { ticketTypeId: string } & Pick<
    RegistrationDoc,
    'name' | 'email' | 'status' | 'heldUntil'
  > &
  Partial<Pick<RegistrationDoc, 'answers' | 'consents' | 'personId' | 'pricePaise'>>;
export async function insert(
  values: NewRegistration,
  session: ClientSession,
): Promise<RegistrationDoc> {
  // 128 random bits: nobody finds a ticket by trying
  const code = randomBytes(16).toString('base64url');
  const [created] = await RegistrationModel.create(
    [{ ...values, code, searchText: searchText(values) }],
    { session },
  );
  if (!created) throw new Error('MongoDB returned no registration');
  const { _id: registrationId, organizationId } = created;
  await TicketCodeModel.create([{ _id: code, organizationId, registrationId }], { session });
  return created.toObject();
}

export async function find(
  organizationId: string,
  registrationId: string,
  session: ClientSession | null = null,
): Promise<RegistrationDoc | null> {
  return RegistrationModel.findOne({ organizationId, _id: registrationId })
    .session(session)
    .lean<RegistrationDoc>();
}
export async function findManyById(
  organizationId: string,
  ids: string[],
): Promise<RegistrationDoc[]> {
  if (ids.length === 0) return [];
  const _id = mongoose.trusted({ $in: ids });
  return RegistrationModel.find({ organizationId, _id }).lean<RegistrationDoc[]>();
}
/** The only way in without an organisation: whoever has the code. */
export async function findByCode(
  code: string,
  session: ClientSession | null = null,
): Promise<RegistrationDoc | null> {
  const found = await TicketCodeModel.findOne({ _id: code })
    .session(session)
    .lean<{ organizationId: string; registrationId: string }>();
  return found && find(found.organizationId.toString(), found.registrationId.toString(), session);
}
export async function findLiveByEmail(
  scope: Scope,
  email: string,
  session: ClientSession,
): Promise<RegistrationDoc | null> {
  return RegistrationModel.findOne({ ...scope, email, status: among(LIVE) })
    .session(session)
    .lean<RegistrationDoc>();
}

type Changes = Partial<
  Pick<RegistrationDoc, 'status' | 'heldUntil' | 'personId' | 'mail' | 'checkedInAt'>
>;
/** Changes a registration that is still in this state. null when it is not. */
export async function move(
  { _id, organizationId }: Key,
  from: RegistrationStatus,
  changes: Changes,
  session: ClientSession | null = null,
): Promise<RegistrationDoc | null> {
  return RegistrationModel.findOneAndUpdate(
    { organizationId, _id, status: from },
    { $set: changes },
    { session, returnDocument: 'after' },
  ).lean<RegistrationDoc>();
}
/** Changes to the money of one registration wait for each other, because all of them write here first. */
export async function lock(
  organizationId: string,
  registrationId: string,
  session: ClientSession,
): Promise<void> {
  await RegistrationModel.updateOne(
    { organizationId, _id: registrationId },
    { $currentDate: { changedAt: true } },
    { session },
  );
}
export async function noteMail(
  { _id, organizationId }: Key,
  mail: 'sent' | 'failed',
): Promise<void> {
  await RegistrationModel.updateOne({ organizationId, _id }, { $set: { mail } });
}

export async function listOverdue(organizationId: string, now: Date): Promise<RegistrationDoc[]> {
  return RegistrationModel.find({
    organizationId,
    status: among(['unconfirmed', 'unpaid']),
    heldUntil: mongoose.trusted({ $lt: now }),
  })
    .limit(500)
    .lean<RegistrationDoc[]>();
}
/** The next ones in line, for each kind of ticket that somebody waits for. */
export async function listWaiting(
  organizationId: string,
  limit: number,
): Promise<RegistrationDoc[]> {
  return RegistrationModel.find({ organizationId, status: 'waiting' })
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit)
    .lean<RegistrationDoc[]>();
}
export async function countWaiting(
  { organizationId }: { organizationId: string },
  ticketTypeId: string,
  session: ClientSession | null = null,
): Promise<number> {
  return RegistrationModel.countDocuments({
    organizationId,
    ticketTypeId,
    status: 'waiting',
  }).session(session);
}
export async function countAll(
  scope: Scope,
  ticketTypeId: string | undefined,
  session: ClientSession,
): Promise<number> {
  return RegistrationModel.countDocuments({
    ...scope,
    ...(ticketTypeId && { ticketTypeId }),
  }).session(session);
}
export async function hasLiveTicket(
  organizationId: string,
  personId: string,
  session: ClientSession,
): Promise<boolean> {
  const found = await RegistrationModel.exists({
    organizationId,
    personId,
    status: among(LIVE),
  }).session(session);
  return found !== null;
}

/** Newest first. */
export async function list(
  scope: Scope,
  { q, status }: { q: string; status?: RegistrationStatus | undefined },
  page: Page,
): Promise<RegistrationDoc[]> {
  const words = q.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return RegistrationModel.find({
    ...scope,
    ...(status && { status }),
    ...(words && { searchText: mongoose.trusted({ $regex: words }) }),
    ...startingAfter<RegistrationDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<RegistrationDoc[]>();
}

export async function setSavedSessions(
  { _id, organizationId }: Key,
  sessionIds: string[],
): Promise<void> {
  const savedSessions = sessionIds.map((id) => new mongoose.Types.ObjectId(id));
  await RegistrationModel.updateOne({ organizationId, _id }, { $set: { savedSessions } });
}
/** How many people with a good ticket have one of these sessions in their own schedule. */
export async function countWhoSaved(scope: Scope, sessionIds: string[]): Promise<number> {
  return RegistrationModel.countDocuments({
    ...scope,
    status: 'confirmed',
    savedSessions: mongoose.trusted({ $in: sessionIds }),
  });
}
export async function listConfirmed(scope: Scope): Promise<RegistrationDoc[]> {
  return RegistrationModel.find({ ...scope, status: 'confirmed' })
    .sort({ _id: 1 })
    .lean<RegistrationDoc[]>();
}
/** Registrations for events that were over before this, and that still say who somebody was. */
export async function listOfOldEvents(
  organizationId: string,
  before: Date,
  limit: number,
): Promise<RegistrationDoc[]> {
  const old = await EventModel.find(
    { organizationId, endsAt: mongoose.trusted({ $lt: before }) },
    { _id: 1 },
  ).lean<{ _id: mongoose.Types.ObjectId }[]>();
  if (old.length === 0) return [];
  const eventId = mongoose.trusted({ $in: old.map(({ _id }) => _id) });
  return RegistrationModel.find({ organizationId, eventId, erasedAt: null })
    .limit(limit)
    .lean<RegistrationDoc[]>();
}

/** For the phones at the doors: everybody, or only who has changed since then. */
export async function listChanged(scope: Scope, since: Date | null): Promise<RegistrationDoc[]> {
  return RegistrationModel.find({
    ...scope,
    ...(since
      ? { changedAt: mongoose.trusted({ $gte: since }) }
      : // Who has given up long ago is not known at the door, and refused for that reason
        { status: among(['confirmed', 'unconfirmed', 'unpaid', 'cancelled']) }),
  })
    .sort({ _id: 1 })
    .lean<RegistrationDoc[]>();
}
/** For each of these people who has a ticket: whether they have come in. */
export async function whoIsHere(scope: Scope, personIds: string[]): Promise<Map<string, boolean>> {
  if (personIds.length === 0) return new Map();
  const personId = mongoose.trusted({ $in: personIds });
  const found = await RegistrationModel.find({ ...scope, status: 'confirmed', personId }).lean<
    RegistrationDoc[]
  >();
  return new Map(found.map((doc) => [doc.personId?.toString() ?? '', doc.checkedInAt !== null]));
}
/** How many of each kind of ticket are expected and here. */
export async function countHere({
  organizationId,
  eventId,
}: Scope): Promise<Map<string, { expected: number; here: number }>> {
  const id = (text: string) => new mongoose.Types.ObjectId(text);
  const rows = await RegistrationModel.aggregate<{
    _id: mongoose.Types.ObjectId;
    expected: number;
    here: number;
  }>([
    {
      $match: {
        organizationId: id(organizationId),
        eventId: id(eventId),
        status: 'confirmed',
      },
    },
    {
      $group: {
        _id: '$ticketTypeId',
        expected: { $sum: 1 },
        here: { $sum: { $cond: [{ $ne: ['$checkedInAt', null] }, 1, 0] } },
      },
    },
  ]);
  return new Map(rows.map(({ _id, expected, here }) => [_id.toString(), { expected, here }]));
}

/** For a draft event that is deleted. It can only have tickets that organisers made themselves. */
export async function removeAll(scope: Scope, session: ClientSession): Promise<void> {
  const found = await RegistrationModel.find({ ...scope }, { code: 1 })
    .session(session)
    .lean<{ code: string }[]>();
  await TicketCodeModel.deleteMany(
    { _id: mongoose.trusted({ $in: found.map(({ code }) => code) }) },
    { session },
  );
  await RegistrationModel.deleteMany({ ...scope }, { session });
  await TicketTypeModel.deleteMany({ ...scope }, { session });
  await FormModel.deleteMany({ ...scope }, { session });
}
