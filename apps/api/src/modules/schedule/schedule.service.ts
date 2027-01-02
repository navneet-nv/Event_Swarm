import type {
  ApplyChanges,
  CreateSession,
  PageQuery,
  ScheduleDiff,
  ScheduleVersion,
  Session,
  SessionChanges,
  SessionContent as ShownContent,
  UpdateSession,
} from '@elswarm/shared';
import { Types, type ClientSession } from 'mongoose';
import { dryRun, inTransaction } from '../../lib/db.ts';
import { badRequest, changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import type { EventDoc } from '../events/event.models.ts';
import * as events from '../events/event.repo.ts';
import * as people from '../people/person.repo.ts';
import * as users from '../users/user.repo.ts';
import type { RevisionDoc, SessionContent, SessionDoc, Snapshot } from './schedule.models.ts';
import * as sessions from './session.repo.ts';
import type { Scope } from './session.repo.ts';

type Names = Map<string, string>;

/** Names for the people in these sessions. Somebody who was deleted since is still shown. */
async function namesOf(org: OrgContext, list: (SessionContent | null)[]): Promise<Names> {
  const ids = list.flatMap((item) => item?.people.map(({ personId }) => personId.toString()) ?? []);
  const found = await people.findMany(org.id, [...new Set(ids)]);
  return new Map(found.map((person) => [person._id.toString(), person.name]));
}

const toContent = (doc: SessionContent, names: Names) => ({
  title: doc.title,
  roomId: doc.roomId?.toString() ?? null,
  startsAt: doc.startsAt.toISOString(),
  endsAt: doc.endsAt.toISOString(),
  status: doc.status,
  people: doc.people.map(({ personId, part }) => ({
    personId: personId.toString(),
    name: names.get(personId.toString()) ?? 'Deleted person',
    part,
  })),
  audience: doc.audience,
});
const toSession = (doc: SessionDoc, names: Names): Session => ({
  id: doc._id.toString(),
  version: doc.version,
  ...toContent(doc, names),
});

async function requireEvent(org: OrgContext, eventId: string): Promise<EventDoc> {
  const event = await events.findEvent(org.id, eventId);
  if (!event) throw notFound();
  return event;
}

export async function listSessions(org: OrgContext, eventId: string, query: PageQuery) {
  await requireEvent(org, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (doc: SessionDoc) => doc.startsAt,
    (page) => sessions.list({ organizationId: org.id, eventId }, page),
  );
  const names = await namesOf(org, docs);
  return { data: docs.map((doc) => toSession(doc, names)), nextCursor };
}

export async function getSession(
  org: OrgContext,
  eventId: string,
  sessionId: string,
): Promise<Session> {
  const found = await sessions.find({ organizationId: org.id, eventId }, sessionId);
  if (!found) throw notFound();
  return toSession(found, await namesOf(org, [found]));
}

/**
 * Refuses a room or a person that does not belong here, and a published session while one of them is
 * taken. Needs lockSchedule first, which keeps the rooms; the people are kept here, because another
 * event may want them too.
 */
async function reserve(
  { organizationId, eventId }: Scope,
  content: SessionContent,
  session: ClientSession,
  exceptId?: string,
): Promise<void> {
  const roomId = content.roomId?.toString();
  const room = roomId ? await events.findRoom(organizationId, eventId, roomId, session) : null;
  if (roomId && !room) throw notFound('This room is not part of the event.');

  const ids = content.people.map(({ personId }) => personId.toString());
  const isPublished = content.status === 'published';
  const found = isPublished
    ? await people.lockPeople(organizationId, ids, session)
    : await people.findMany(organizationId, ids, session);
  if (found.length < ids.length) throw notFound('One of these people does not exist any more.');
  if (!isPublished) return;

  if (roomId && room) {
    const taken = await sessions.findInRoom(organizationId, roomId, content, exceptId, session);
    if (taken) {
      throw conflict('room-taken', `${room.name} is taken at that time by “${taken.title}”.`);
    }
  }
  const busy = await sessions.findWithPeople(organizationId, ids, content, exceptId, session);
  if (busy) {
    const inBoth = new Set(busy.people.map(({ personId }) => personId.toString()));
    const names = found.filter(({ _id }) => inBoth.has(_id.toString())).map(({ name }) => name);
    const elsewhere = busy.eventId.toString() === eventId ? '' : ' in another event';
    throw conflict(
      'person-taken',
      `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} in “${busy.title}”${elsewhere} at that time.`,
    );
  }
}

type Change = RevisionDoc['changes'][number];
type Work<T> = (tx: {
  scope: Scope;
  session: ClientSession;
  event: EventDoc;
  /** Everything that changes a session goes through here, so the history is complete. */
  note: (before: SessionDoc | null, after: SessionDoc | null) => void;
}) => Promise<T>;

type Options = { expected?: number; restoredFrom?: number };

/** One numbered change to the schedule, as a part of a transaction that does more. */
async function changeScheduleIn<T>(
  session: ClientSession,
  org: OrgContext,
  eventId: string,
  work: Work<T>,
  options: Options = {},
): Promise<T> {
  const event = await events.lockSchedule(org.id, eventId, session, options.expected);
  if (!event) {
    if (await events.findEvent(org.id, eventId, session)) throw changedByOthers();
    throw notFound();
  }
  const changes: Change[] = [];
  const scope = { organizationId: org.id, eventId };
  const result = await work({
    scope,
    session,
    event,
    note: (before, after) => {
      const sessionId = (after ?? before)?._id;
      if (!sessionId) return;
      changes.push({
        sessionId,
        before: before && sessions.toSnapshot(before),
        after: after && sessions.toSnapshot(after),
      });
    },
  });
  await sessions.insertRevision(
    {
      ...scope,
      number: event.scheduleVersion,
      by: org.userId,
      changes,
      ...(options.restoredFrom !== undefined && { restoredFrom: options.restoredFrom }),
    },
    session,
  );
  return result;
}
const changeSchedule = <T>(org: OrgContext, eventId: string, work: Work<T>, options?: Options) =>
  inTransaction((session) => changeScheduleIn(session, org, eventId, work, options));

const toPeople = (list: CreateSession['people']) =>
  list.map(({ personId, part }) => ({ personId: new Types.ObjectId(personId), part }));

const toNewContent = (input: CreateSession): SessionContent => ({
  ...input,
  roomId: input.roomId ? new Types.ObjectId(input.roomId) : null,
  startsAt: new Date(input.startsAt),
  endsAt: new Date(input.endsAt),
  people: toPeople(input.people),
});
const toChanges = (input: SessionChanges): Partial<SessionContent> => ({
  ...(input.title !== undefined && { title: input.title }),
  ...(input.audience !== undefined && { audience: input.audience }),
  ...(input.status !== undefined && { status: input.status }),
  ...(input.startsAt !== undefined && { startsAt: new Date(input.startsAt) }),
  ...(input.endsAt !== undefined && { endsAt: new Date(input.endsAt) }),
  ...(input.people !== undefined && { people: toPeople(input.people) }),
  ...(input.roomId !== undefined && {
    roomId: input.roomId ? new Types.ObjectId(input.roomId) : null,
  }),
});

export async function createSession(
  org: OrgContext,
  eventId: string,
  input: CreateSession,
): Promise<Session> {
  const content = toNewContent(input);
  const created = await changeSchedule(org, eventId, async ({ scope, session, note }) => {
    await reserve(scope, content, session);
    const doc = await sessions.insert(scope, content, session);
    note(null, doc);
    await audit.record(org, 'session.created', doc._id, session);
    return doc;
  });
  return toSession(created, await namesOf(org, [created]));
}

export async function updateSession(
  org: OrgContext,
  eventId: string,
  sessionId: string,
  input: UpdateSession,
): Promise<Session> {
  const changes = toChanges(input);
  const updated = await changeSchedule(org, eventId, async ({ scope, session, note }) => {
    const before = await sessions.find(scope, sessionId, session);
    if (!before) throw notFound();
    const planned: SessionContent = { ...before, ...changes };
    if (planned.endsAt <= planned.startsAt) throw badRequest('The end must be after the start.');
    await reserve(scope, planned, session, sessionId);
    const after = await sessions.update(scope, sessionId, input.version, changes, session);
    if (!after) throw changedByOthers();
    note(before, after);
    await audit.record(org, 'session.updated', sessionId, session, {
      fields: Object.keys(changes),
    });
    return after;
  });
  return toSession(updated, await namesOf(org, [updated]));
}

export async function deleteSession(
  org: OrgContext,
  eventId: string,
  sessionId: string,
): Promise<void> {
  await changeSchedule(org, eventId, async ({ scope, session, note }) => {
    const before = await sessions.find(scope, sessionId, session);
    if (!before) throw notFound();
    await sessions.remove(scope, [before._id], session);
    note(before, null);
    await audit.record(org, 'session.deleted', sessionId, session);
  });
}

// Several changes at once ------------------------------------------------------------------------------

type Step = {
  /** Keeps its ID when it comes back. */
  sessionId?: Types.ObjectId;
  before: SessionDoc | null;
  after: (SessionContent & { version?: number }) | null;
};
type Done = { before: SessionDoc | null; after: SessionDoc | null };

/**
 * All of them leave first and then take their new places. One after the other, two sessions that swap
 * their rooms would be in each other's way.
 */
async function takeSteps(
  steps: Step[],
  { scope, session, note }: Pick<Parameters<Work<void>>[0], 'scope' | 'session' | 'note'>,
): Promise<Done[]> {
  const leaving = steps.flatMap(({ before }) => (before ? [before._id] : []));
  await sessions.remove(scope, leaving, session);
  const done: Done[] = [];
  for (const { before, after: content, sessionId } of steps) {
    let after: SessionDoc | null = null;
    if (content) {
      await reserve(scope, content, session);
      const version = Math.max(content.version ?? 0, before?.version ?? 0) + 1;
      const _id = sessionId ?? before?._id ?? new Types.ObjectId();
      after = await sessions.insert(scope, { ...content, _id, version }, session);
    }
    note(before, after);
    done.push({ before, after });
  }
  return done;
}

/** All of them or none: when two drafts are in one room at the same time, the message says which. */
export async function publishDrafts(
  org: OrgContext,
  eventId: string,
  scheduleVersion: number,
): Promise<{ published: number }> {
  return changeSchedule(
    org,
    eventId,
    async (tx) => {
      const all = await sessions.listAll(tx.scope, tx.session);
      const drafts = all.filter(({ status }) => status === 'draft');
      if (drafts.length === 0) throw conflict('no-drafts', 'There are no drafts to publish.');
      const done = await takeSteps(
        drafts.map((before) => ({ before, after: { ...before, status: 'published' as const } })),
        tx,
      );
      for (const { after } of done) {
        if (after) await audit.record(org, 'session.updated', after._id, tx.session);
      }
      return { published: done.length };
    },
    { expected: scheduleVersion },
  );
}

/** What an approved proposal does. It is one version of the schedule, so one click undoes it. */
export async function applyChanges(
  org: OrgContext,
  eventId: string,
  { scheduleVersion, changes }: ApplyChanges,
  transaction: ClientSession,
): Promise<Done[]> {
  const now = new Date();
  const hasStarted = ({ status, startsAt }: SessionContent) =>
    status === 'published' && startsAt <= now;
  return changeScheduleIn(
    transaction,
    org,
    eventId,
    async (tx) => {
      const steps: Step[] = [];
      for (const change of changes) {
        if (change.do === 'add') {
          steps.push({ before: null, after: toNewContent(change.session) });
          continue;
        }
        const before = await sessions.find(tx.scope, change.sessionId, tx.session);
        if (!before) throw notFound('One of these sessions does not exist any more.');
        if (hasStarted(before)) {
          throw conflict('session-started', `“${before.title}” has already started.`);
        }
        const after = change.do === 'delete' ? null : { ...before, ...toChanges(change.set) };
        steps.push({ before, after });
      }
      for (const { after } of steps) {
        if (!after) continue;
        if (after.endsAt <= after.startsAt) throw badRequest('The end must be after the start.');
        if (hasStarted(after)) {
          throw conflict('in-the-past', `“${after.title}” would start in the past.`);
        }
      }
      const done = await takeSteps(steps, tx);
      for (const { before, after } of done) {
        const action = !before ? 'created' : after ? 'updated' : 'deleted';
        const id = (after ?? before)?._id ?? '';
        await audit.record(org, `session.${action}`, id, tx.session);
      }
      return done;
    },
    { expected: scheduleVersion },
  );
}

/** New sessions from an import. Returns the version of the schedule that this made. */
export async function addSessions(
  org: OrgContext,
  eventId: string,
  list: CreateSession[],
  transaction: ClientSession,
): Promise<number> {
  return changeScheduleIn(transaction, org, eventId, async (tx) => {
    await takeSteps(
      list.map((input) => ({ before: null, after: toNewContent(input) })),
      tx,
    );
    return tx.event.scheduleVersion;
  });
}

/** Tries it out with every check, shows the result, and changes nothing. */
export async function previewChanges(
  org: OrgContext,
  eventId: string,
  action: ApplyChanges,
): Promise<{ before: ShownContent | null; after: ShownContent | null }[]> {
  const done = await dryRun((session) => applyChanges(org, eventId, action, session));
  const names = await namesOf(
    org,
    done.flatMap(({ before, after }) => [before, after]),
  );
  return done.map(({ before, after }) => ({
    before: before && toContent(before, names),
    after: after && toContent(after, names),
  }));
}

// History -----------------------------------------------------------------------------------------

const isSame = (a: SessionContent | null, b: SessionContent | null) => {
  // `version` counts changes. Two sessions that say the same are the same.
  const say = (item: SessionContent | null) =>
    item && JSON.stringify(toContent(item, new Map<string, string>()));
  return say(a) === say(b);
};

function describe({ before, after }: Pick<Change, 'before' | 'after'>): string {
  const title = `“${(after ?? before)?.title ?? ''}”`;
  if (!before) return `${title} added`;
  if (!after) return `${title} deleted`;
  const changed = [
    before.title !== after.title && `renamed from “${before.title}”`,
    before.status !== after.status && after.status,
    (+before.startsAt !== +after.startsAt || +before.endsAt !== +after.endsAt) && 'moved',
    String(before.roomId) !== String(after.roomId) && 'changed room',
    JSON.stringify(before.people) !== JSON.stringify(after.people) && 'changed people',
    before.audience !== after.audience && 'changed audience',
  ].filter((text) => text !== false);
  return `${title} ${changed.join(', ') || 'saved without changes'}`;
}

export async function listVersions(org: OrgContext, eventId: string, query: PageQuery) {
  await requireEvent(org, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (doc: RevisionDoc) => doc.at,
    (page) => sessions.listRevisions({ organizationId: org.id, eventId }, page),
  );
  const authors = await users.findMany([...new Set(docs.map(({ by }) => by))]);
  const names = new Map(authors.map((user) => [user._id.toString(), user.name]));
  const data = docs.map((doc): ScheduleVersion => ({
    number: doc.number,
    at: doc.at.toISOString(),
    by: names.get(doc.by.toString()) ?? 'Deleted account',
    summary: doc.changes.map(describe),
    restoredFrom: doc.restoredFrom,
  }));
  return { data, nextCursor };
}

type Difference = { sessionId: Types.ObjectId; then: Snapshot | null; now: SessionDoc | null };

/** Goes back through the history: the oldest "before" of a session after a version is how it was. */
async function differences(
  scope: Scope,
  number: number,
  session: ClientSession | null = null,
): Promise<Difference[]> {
  const then = new Map<string, Change>();
  for (const { changes } of await sessions.revisionsAfter(scope, number, session)) {
    for (const change of changes) {
      const id = change.sessionId.toString();
      if (!then.has(id)) then.set(id, change);
    }
  }
  const ids = [...then.values()].map(({ sessionId }) => sessionId);
  const current = await sessions.findMany(scope, ids, session);
  const now = new Map(current.map((doc) => [doc._id.toString(), doc]));
  return [...then.values()]
    .map(({ sessionId, before }) => ({
      sessionId,
      then: before,
      now: now.get(sessionId.toString()) ?? null,
    }))
    .filter((difference) => !isSame(difference.then, difference.now));
}

export async function compareVersion(
  org: OrgContext,
  eventId: string,
  number: number,
): Promise<ScheduleDiff> {
  const event = await requireEvent(org, eventId);
  if (number > event.scheduleVersion) throw notFound();
  const found = await differences({ organizationId: org.id, eventId }, number);
  const names = await namesOf(
    org,
    found.flatMap(({ then, now }) => [then, now]),
  );
  return {
    data: found.map(({ sessionId, then, now }) => ({
      sessionId: sessionId.toString(),
      then: then && toContent(then, names),
      now: now && toContent(now, names),
    })),
  };
}

/**
 * Makes the schedule say what it said at a version. It is a new change with its own number, so
 * nothing in the history is lost and it can be undone in the same way.
 */
export async function restoreVersion(
  org: OrgContext,
  eventId: string,
  number: number,
  expected: number,
): Promise<ScheduleDiff> {
  await inTransaction((session) => restoreVersionIn(session, org, eventId, number, expected));
  return compareVersion(org, eventId, number);
}

/** The same as a part of a transaction that does more. */
export async function restoreVersionIn(
  transaction: ClientSession,
  org: OrgContext,
  eventId: string,
  number: number,
  expected: number,
): Promise<void> {
  const event = await events.findEvent(org.id, eventId, transaction);
  if (!event || number > event.scheduleVersion) throw notFound();
  await changeScheduleIn(
    transaction,
    org,
    eventId,
    async ({ scope, session, note }) => {
      const found = await differences(scope, number, session);
      if (found.length === 0) {
        throw conflict('nothing-to-restore', 'The schedule is already the same as that version.');
      }
      const steps = found.map(({ sessionId, then, now }) => ({
        sessionId,
        before: now,
        after: then,
      }));
      await takeSteps(steps, { scope, session, note });
      await audit.record(org, 'schedule.restored', eventId, session, { to: number });
    },
    { expected, restoredFrom: number },
  );
}
