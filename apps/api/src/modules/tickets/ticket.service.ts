import type {
  AddRegistration,
  CreateTicketType,
  Question,
  Registration,
  RegistrationForm,
  RegistrationQuery,
  TicketType,
  UpdateTicketType,
} from '@elswarm/shared';
import type { ClientSession, Types } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import * as people from '../people/person.repo.ts';
import type { RegistrationDoc, TicketTypeDoc } from './ticket.models.ts';
import * as tickets from './ticket.repo.ts';
import type { Scope } from './ticket.repo.ts';

const scopeOf = (org: OrgContext, eventId: string): Scope => ({ organizationId: org.id, eventId });
async function requireEvent(org: OrgContext, eventId: string, session?: ClientSession) {
  if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
}

// Kinds of tickets -------------------------------------------------------------------------------

async function toType(doc: TicketTypeDoc): Promise<TicketType> {
  const { _id, organizationId, name, description, limit, isOpen, closesAt, taken, version } = doc;
  const id = _id.toString();
  return {
    ...{ id, name, description, limit, isOpen, taken, version },
    closesAt: closesAt?.toISOString() ?? null,
    waiting: await tickets.countWaiting({ organizationId: organizationId.toString() }, id),
  };
}
async function withUniqueName<T>(name: string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('ticket-type-exists', `There is already a ticket called “${name ?? ''}”.`);
  }
}

export async function listTypes(org: OrgContext, eventId: string): Promise<TicketType[]> {
  await requireEvent(org, eventId);
  return Promise.all((await tickets.listTypes(scopeOf(org, eventId))).map(toType));
}

export async function createType(
  org: OrgContext,
  eventId: string,
  { closesAt, ...values }: CreateTicketType,
): Promise<TicketType> {
  const created = await withUniqueName(values.name, () =>
    inTransaction(async (session) => {
      await requireEvent(org, eventId, session);
      const all = { ...values, closesAt: closesAt ? new Date(closesAt) : null };
      const doc = await tickets.insertType(scopeOf(org, eventId), all, session);
      await audit.record(org, 'ticket-type.created', doc._id, session);
      return doc;
    }),
  );
  return toType(created);
}

export async function updateType(
  org: OrgContext,
  eventId: string,
  id: string,
  { version, closesAt, ...input }: UpdateTicketType,
): Promise<TicketType> {
  const scope = scopeOf(org, eventId);
  const changes = {
    ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
    ...(closesAt !== undefined && { closesAt: closesAt ? new Date(closesAt) : null }),
  };
  const updated = await withUniqueName(input.name, () =>
    inTransaction(async (session) => {
      if (!(await tickets.findType(scope, id, session))) throw notFound();
      const after = await tickets.updateType(scope, id, version, changes, session);
      if (!after) throw changedByOthers();
      await audit.record(org, 'ticket-type.updated', id, session, { fields: Object.keys(changes) });
      return after;
    }),
  );
  return toType(updated);
}

/** Only one that nobody ever had. Otherwise people would hold a ticket of a kind that is gone. */
export async function deleteType(org: OrgContext, eventId: string, id: string): Promise<void> {
  const scope = scopeOf(org, eventId);
  await inTransaction(async (session) => {
    if (!(await tickets.findType(scope, id, session))) throw notFound();
    // Takes the place counter, so that nobody can register in the same moment
    await tickets.takePlace(scope, id, session, true);
    if ((await tickets.countAll(scope, id, session)) > 0) {
      throw conflict('ticket-type-in-use', 'People have this ticket. Close it instead.');
    }
    await tickets.removeType(scope, id, session);
    await audit.record(org, 'ticket-type.deleted', id, session);
  });
}

// The form ---------------------------------------------------------------------------------------

export async function readForm(org: OrgContext, eventId: string): Promise<RegistrationForm> {
  await requireEvent(org, eventId);
  return { questions: await tickets.readQuestions(scopeOf(org, eventId)) };
}
/** Answers keep the question as it was, so old ones stay readable after a change. */
export async function saveForm(
  org: OrgContext,
  eventId: string,
  { questions }: RegistrationForm,
): Promise<RegistrationForm> {
  await inTransaction(async (session) => {
    await requireEvent(org, eventId, session);
    await tickets.saveQuestions(scopeOf(org, eventId), questions, session);
    await audit.record(org, 'registration-form.updated', eventId, session, {
      questions: questions.length,
    });
  });
  return { questions };
}
export const labelled = (questions: Question[], answers: Record<string, string>) =>
  questions.flatMap(({ id, label }) => {
    const answer = answers[id]?.trim();
    return answer ? [{ question: label, answer }] : [];
  });

// Registrations ----------------------------------------------------------------------------------

const toRegistration = (doc: RegistrationDoc, types: Map<string, string>): Registration => ({
  id: doc._id.toString(),
  code: doc.code,
  name: doc.name,
  email: doc.email,
  ticketType: types.get(doc.ticketTypeId.toString()) ?? '',
  status: doc.status,
  answers: doc.answers.map(({ question, answer }) => ({ question, answer })),
  wantsNews: doc.consents.some(({ to }) => to === 'news'),
  mail: doc.mail,
  personId: doc.personId?.toString() ?? null,
  checkedInAt: doc.checkedInAt?.toISOString() ?? null,
  createdAt: doc.createdAt.toISOString(),
});
const namesOf = (types: TicketTypeDoc[]) =>
  new Map(types.map(({ _id, name }) => [_id.toString(), name]));

export async function listRegistrations(
  org: OrgContext,
  eventId: string,
  { q, status, ...query }: RegistrationQuery,
) {
  await requireEvent(org, eventId);
  const scope = scopeOf(org, eventId);
  const types = namesOf(await tickets.listTypes(scope));
  const { docs, nextCursor } = await readPage(
    query,
    (doc: RegistrationDoc) => doc.createdAt,
    (page) => tickets.list(scope, { q, status }, page),
  );
  return { data: docs.map((doc) => toRegistration(doc, types)), nextCursor };
}

/**
 * The person behind a ticket, for messages and for the schedule. Somebody who is known by their address
 * keeps the name that the organisers gave them.
 */
export async function personFor(
  organizationId: string,
  { name, email }: Pick<RegistrationDoc, 'name' | 'email'>,
  session: ClientSession,
): Promise<Types.ObjectId> {
  const [known] = email ? await people.findByEmails(organizationId, [email], session) : [];
  if (known) return known._id;
  return (await people.insert(organizationId, { name, email, phone: null }, session))._id;
}

/** Somebody whom the organisers let in themselves, also when it is full. */
export async function addRegistration(
  org: OrgContext,
  eventId: string,
  { ticketTypeId, name, email }: AddRegistration,
): Promise<Registration> {
  const scope = scopeOf(org, eventId);
  return inTransaction(async (session) => {
    await requireEvent(org, eventId, session);
    const type = await tickets.findType(scope, ticketTypeId, session);
    if (!type) throw notFound();
    if (email && (await tickets.findLiveByEmail(scope, email, session))) {
      throw conflict('has-ticket', 'There is already a ticket for this address.');
    }
    await tickets.takePlace(scope, ticketTypeId, session, true);
    const personId = await personFor(org.id, { name, email }, session);
    const values = { ...scope, ticketTypeId, name, email, personId, heldUntil: null };
    const doc = await tickets.insert({ ...values, status: 'confirmed' }, session);
    await audit.record(org, 'registration.added', doc._id, session);
    return toRegistration(doc, namesOf([type]));
  });
}

/** Ends a registration and gives its place back. True when it did. */
export async function endRegistration(
  doc: RegistrationDoc,
  status: 'cancelled' | 'expired',
  session: ClientSession,
): Promise<boolean> {
  if (doc.status === 'cancelled' || doc.status === 'expired') return false;
  if (!(await tickets.move(doc, doc.status, { status, heldUntil: null }, session))) return false;
  if (doc.status !== 'waiting') await tickets.givePlaceBack(doc, session);
  return true;
}

export async function cancelRegistration(org: OrgContext, registrationId: string): Promise<void> {
  await inTransaction(async (session) => {
    const doc = await tickets.find(org.id, registrationId, session);
    if (!doc) throw notFound();
    if (!(await endRegistration(doc, 'cancelled', session))) return;
    await audit.record(org, 'registration.cancelled', registrationId, session);
  });
}
