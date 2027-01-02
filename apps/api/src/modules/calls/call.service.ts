import {
  CALL_HOURS,
  callableNumber,
  maskNumber,
  openingOf,
  toLocal,
  type Call,
  type CallList,
  type CallTalk,
  type PageQuery,
  type Preview,
  type StartCalls,
} from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import type { CallBrief } from '../../agents/call-task.ts';
import { loadSchedule } from '../../agents/context.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import type { EventDoc } from '../events/event.models.ts';
import * as events from '../events/event.repo.ts';
import { suppressedOf } from '../messages/suppression.ts';
import * as organizations from '../organizations/organization.repo.ts';
import type { PersonDoc } from '../people/person.model.ts';
import * as people from '../people/person.repo.ts';
import * as runs from '../runs/run.repo.ts';
import type { CallDoc, CallListDoc } from './call.models.ts';
import * as calls from './call.repo.ts';

type Words = Pick<StartCalls, 'say' | 'question' | 'language'>;
type CallsPreview = Extract<Preview, { kind: 'phone.start_calls' }>;
const MAX_TURNS = 100;

async function requireEvent(organizationId: string, eventId: string, session?: ClientSession) {
  const event = await events.findEvent(organizationId, eventId, session);
  if (!event) throw notFound();
  return event;
}
async function requireOrganization(organizationId: string) {
  const organization = await organizations.findById(organizationId);
  if (!organization) throw notFound();
  return organization;
}
async function findEverybody(
  org: OrgContext,
  personIds: string[],
  session: ClientSession | null = null,
): Promise<PersonDoc[]> {
  const found = await people.findMany(org.id, personIds, session);
  if (found.length < personIds.length) {
    throw notFound('One of these people does not exist any more.');
  }
  return found;
}
/** Who can be called, who has no good number, and who asked us not to. */
async function sortOut(org: OrgContext, everybody: PersonDoc[], session?: ClientSession) {
  const withNumber = everybody.map((person) => ({ person, number: callableNumber(person.phone) }));
  const numbers = withNumber.flatMap(({ number }) => number ?? []);
  const refused = await suppressedOf(org.id, numbers, session);
  return withNumber.map(({ person, number }) => ({
    person,
    number,
    isRefused: number !== null && refused.has(number),
  }));
}

/** Who would be called, and how each call begins. */
export async function previewCalls(
  org: OrgContext,
  eventId: string,
  { say, question, language, personIds }: StartCalls,
): Promise<CallsPreview> {
  const [event, { name: organization }] = await Promise.all([
    requireEvent(org.id, eventId),
    requireOrganization(org.id),
  ]);
  const sorted = await sortOut(org, await findEverybody(org, personIds));
  const reached = sorted.flatMap(({ person, number, isRefused }) =>
    number && !isRefused ? [{ name: person.name, number: maskNumber(number) }] : [],
  );
  const [first] = reached;
  if (!first) {
    throw badRequest(
      'None of these people can be called. A number needs its country code, like +91 98765 43210.',
    );
  }
  return {
    kind: 'phone.start_calls',
    language,
    people: reached,
    withoutNumber: sorted.filter(({ number }) => !number).map(({ person }) => person.name),
    refused: sorted.filter(({ isRefused }) => isRefused).length,
    question,
    opening: openingOf(
      { name: first.name, organization, event: event.name, say, question },
      language,
    ),
  };
}

const hourAt = ({ timezone }: Pick<EventDoc, 'timezone'>, now: Date) =>
  Number(toLocal(now.toISOString(), timezone).slice(11, 13));
/** Why nobody may be called at this hour, or null. */
export function outsideCallHours(event: Pick<EventDoc, 'timezone'>, now = new Date()) {
  const hour = hourAt(event, now);
  if (hour >= CALL_HOURS.from && hour < CALL_HOURS.until) return null;
  const time = toLocal(now.toISOString(), event.timezone).slice(11);
  return `It is ${time} there. People are only called between ${CALL_HOURS.from}:00 and ${CALL_HOURS.until}:00.`;
}
export async function requireCallHours(org: OrgContext, eventId: string): Promise<void> {
  const problem = outsideCallHours(await requireEvent(org.id, eventId));
  if (problem) throw conflict('outside-call-hours', problem);
}

/** Writes down one call for each person. Nobody is called here: that is the job calls.dial. */
export async function createCallList(
  org: OrgContext,
  eventId: string,
  { say, question, language, personIds }: StartCalls,
  session: ClientSession,
): Promise<string> {
  await requireEvent(org.id, eventId, session);
  const sorted = await sortOut(org, await findEverybody(org, personIds, session), session);
  const values = { organizationId: org.id, eventId, say, question, language, by: org.userId };
  const created = await calls.insertList(values, session);
  const listId = created._id.toString();
  await calls.insertCalls(
    { organizationId: org.id, listId, eventId },
    sorted.map(({ person, number, isRefused }) => {
      const problem = !number
        ? 'There is no number with a country code.'
        : isRefused
          ? 'They do not want calls any more.'
          : null;
      return {
        personId: person._id,
        name: person.name,
        phone: number ?? '',
        status: problem ? 'cancelled' : 'waiting',
        problem,
      };
    }),
    session,
  );
  await audit.record(org, 'calls.created', listId, session, { people: sorted.length });
  return listId;
}

/** What the agent is told before it talks to somebody. */
export async function briefFor(
  organizationId: string,
  eventId: string,
  { say, question, language }: Words,
  person: { personId: string; name: string },
): Promise<CallBrief> {
  const org: OrgContext = { id: organizationId, role: 'viewer', userId: person.personId };
  const [{ name: organization }, { event, sessions, line }] = await Promise.all([
    requireOrganization(organizationId),
    loadSchedule({ org, eventId, isPublic: false }),
  ]);
  const mine = sessions.filter(
    (session) =>
      session.status !== 'draft' &&
      session.people.some(({ personId }) => personId.toString() === person.personId),
  );
  const [first, last] = [event.startsAt, event.endsAt].map((moment) =>
    toLocal(moment.toISOString(), event.timezone).slice(0, 10),
  );
  return {
    name: person.name,
    organization,
    event: {
      name: event.name,
      days: first === last ? `${first}` : `${first} to ${last}`,
      timezone: event.timezone,
    },
    opening: openingOf(
      { name: person.name, organization, event: event.name, say, question },
      language,
    ),
    question,
    language,
    sessions: mine.map((session) => {
      const { id: _id, ...shown } = line(session);
      return shown;
    }),
  };
}

// Looking at them ---------------------------------------------------------------------------------

export async function listCallLists(org: OrgContext, eventId: string, query: PageQuery) {
  await requireEvent(org.id, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (doc: CallListDoc) => doc.createdAt,
    (page) => calls.listLists(org.id, eventId, page),
  );
  const data = await Promise.all(
    docs.map(async (doc): Promise<CallList> => {
      const listId = doc._id.toString();
      const { say, question, status } = doc;
      const counts = await calls.count({ organizationId: org.id, listId });
      return {
        id: listId,
        say,
        question,
        status,
        ...counts,
        createdAt: doc.createdAt.toISOString(),
      };
    }),
  );
  return { data, nextCursor };
}

const secondsOf = ({ answeredAt, endedAt }: CallDoc) =>
  answeredAt && endedAt ? Math.round((endedAt.getTime() - answeredAt.getTime()) / 1000) : null;

export async function listCalls(org: OrgContext, listId: string): Promise<{ data: Call[] }> {
  const scope = { organizationId: org.id, listId };
  if (!(await calls.findList(scope))) throw notFound();
  const docs = await calls.listCalls(scope);
  return {
    data: docs.map((doc) => {
      const { _id, name, status, result, note, problem } = doc;
      return { id: _id.toString(), name, status, result, note, problem, seconds: secondsOf(doc) };
    }),
  };
}

/** The words of both sides, as they were understood and as they were heard. */
export async function readTalk(org: OrgContext, callId: string): Promise<CallTalk> {
  const call = await calls.find({ organizationId: org.id, callId });
  if (!call) throw notFound();
  if (!call.answeredAt) return { lines: [] };
  const list = await calls.findList({ organizationId: org.id, listId: call.listId.toString() });
  const { name: organization } = await requireOrganization(org.id);
  const event = await events.findEvent(org.id, call.eventId.toString());
  const scope = { organizationId: org.id, eventId: call.eventId.toString(), by: callId };
  const turns = await runs.list(scope, callId, { limit: MAX_TURNS });
  const lines = turns
    .toReversed()
    .flatMap(({ text, answer }): CallTalk['lines'] => [
      { by: 'person', text },
      ...(answer ? [{ by: 'agent' as const, text: answer }] : []),
    ]);
  if (!list || !event) return { lines };
  const opening = openingOf(
    { name: call.name, organization, event: event.name, ...list },
    list.language,
  );
  return { lines: [{ by: 'agent', text: opening }, ...lines] };
}
