import type {
  CreateEvent,
  CreateRoom,
  CreateSession,
  Event,
  PageQuery,
  Room,
  Session,
  UpdateEvent,
  UpdateSession,
} from '@elswarm/shared';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import type { EventDoc, RoomDoc, SessionDoc } from './event.models.ts';
import * as events from './event.repo.ts';
import * as sessions from './session.repo.ts';

const toEvent = (doc: EventDoc): Event => ({
  id: doc._id.toString(),
  name: doc.name,
  timezone: doc.timezone,
  startsAt: doc.startsAt.toISOString(),
  endsAt: doc.endsAt.toISOString(),
  status: doc.status,
  version: doc.version,
});
const toRoom = (doc: RoomDoc): Room => ({
  id: doc._id.toString(),
  name: doc.name,
  capacity: doc.capacity,
});
const toSession = (doc: SessionDoc): Session => ({
  id: doc._id.toString(),
  title: doc.title,
  roomId: doc.roomId?.toString() ?? null,
  startsAt: doc.startsAt.toISOString(),
  endsAt: doc.endsAt.toISOString(),
  status: doc.status,
  version: doc.version,
});

const changedByOthers = () =>
  conflict(
    'changed-by-others',
    'Somebody else changed this just now. Look at it again, then save.',
  );

/** The fields that were sent, with times as dates. */
function toChanges<T extends { version: number }>({ version: _version, ...fields }: T) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        key.endsWith('At') && typeof value === 'string' ? new Date(value) : value,
      ]),
  );
}

type Timed = { _id: { toString(): string }; startsAt: Date };
async function readPage<Doc extends Timed, Out>(
  { limit, cursor }: PageQuery,
  read: (page: events.Page) => Promise<Doc[]>,
  convert: (doc: Doc) => Out,
) {
  // One more than asked for shows whether there is a next page
  const docs = await read({ limit: limit + 1, after: cursor ? decodeCursor(cursor) : undefined });
  const data = docs.slice(0, limit);
  const last = docs.length > limit ? data.at(-1) : undefined;
  return {
    data: data.map(convert),
    nextCursor: last ? encodeCursor({ at: last.startsAt, id: last._id.toString() }) : null,
  };
}

export async function createEvent(org: OrgContext, input: CreateEvent): Promise<Event> {
  return inTransaction(async (session) => {
    const created = await events.insertEvent(org.id, input, session);
    const subjectId = created._id.toString();
    await audit.append(
      { organizationId: org.id, actor: org.userId, action: 'event.created', subjectId },
      session,
    );
    return toEvent(created);
  });
}

export const listEvents = (org: OrgContext, query: PageQuery) =>
  readPage(query, (page) => events.listEvents(org.id, page), toEvent);

export async function getEvent(org: OrgContext, eventId: string): Promise<Event> {
  const found = await events.findEvent(org.id, eventId);
  if (!found) throw notFound();
  return toEvent(found);
}

export async function updateEvent(
  org: OrgContext,
  eventId: string,
  input: UpdateEvent,
): Promise<Event> {
  return inTransaction(async (session) => {
    const before = await events.findEvent(org.id, eventId, session);
    if (!before) throw notFound();
    const changes = toChanges(input);
    const { startsAt, endsAt } = { ...before, ...changes };
    if (endsAt <= startsAt) throw badRequest('The end must be after the start.');
    const after = await events.updateEvent(org.id, eventId, input.version, changes, session);
    if (!after) throw changedByOthers();
    await audit.append(
      {
        organizationId: org.id,
        actor: org.userId,
        action: 'event.updated',
        subjectId: eventId,
        details: { fields: Object.keys(changes) },
      },
      session,
    );
    return toEvent(after);
  });
}

export async function createRoom(
  org: OrgContext,
  eventId: string,
  input: CreateRoom,
): Promise<Room> {
  try {
    return await inTransaction(async (session) => {
      if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
      const created = await events.insertRoom(org.id, eventId, input, session);
      const subjectId = created._id.toString();
      await audit.append(
        { organizationId: org.id, actor: org.userId, action: 'room.created', subjectId },
        session,
      );
      return toRoom(created);
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('room-exists', `This event already has a room called “${input.name}”.`);
  }
}

export async function listRooms(org: OrgContext, eventId: string): Promise<Room[]> {
  await getEvent(org, eventId);
  return (await events.listRooms(org.id, eventId)).map(toRoom);
}

export async function listSessions(org: OrgContext, eventId: string, query: PageQuery) {
  await getEvent(org, eventId);
  const scope = { organizationId: org.id, eventId };
  return readPage(query, (page) => sessions.list(scope, page), toSession);
}

type Booking = Pick<SessionDoc, 'startsAt' | 'endsAt' | 'status'> & { roomId: string | null };
type TransactionSession = Parameters<Parameters<typeof inTransaction>[0]>[0];

/** Refuses a room of another event, and a published session while the room is taken. */
async function reserve(
  scope: { organizationId: string; eventId: string },
  { roomId, startsAt, endsAt, status }: Booking,
  session: TransactionSession,
  exceptId?: string,
): Promise<void> {
  if (!roomId) return;
  const room = await sessions.lockRoom(scope, roomId, session);
  if (!room) throw notFound('This room is not part of the event.');
  if (status !== 'published') return;
  const clash = await sessions.findClash(scope, { roomId, startsAt, endsAt, exceptId }, session);
  if (clash) {
    throw conflict('room-taken', `${room.name} is taken at that time by “${clash.title}”.`);
  }
}

export async function createSession(
  org: OrgContext,
  eventId: string,
  input: CreateSession,
): Promise<Session> {
  const scope = { organizationId: org.id, eventId };
  const values = {
    ...input,
    startsAt: new Date(input.startsAt),
    endsAt: new Date(input.endsAt),
  };
  return inTransaction(async (session) => {
    if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
    await reserve(scope, values, session);
    const created = await sessions.insert(scope, values, session);
    const subjectId = created._id.toString();
    await audit.append(
      { organizationId: org.id, actor: org.userId, action: 'session.created', subjectId },
      session,
    );
    return toSession(created);
  });
}

export async function updateSession(
  org: OrgContext,
  eventId: string,
  sessionId: string,
  input: UpdateSession,
): Promise<Session> {
  const scope = { organizationId: org.id, eventId };
  return inTransaction(async (session) => {
    const before = await sessions.find(scope, sessionId, session);
    if (!before) throw notFound();
    const changes = toChanges(input);
    const planned: Booking = {
      startsAt: before.startsAt,
      endsAt: before.endsAt,
      status: before.status,
      roomId: before.roomId?.toString() ?? null,
      ...changes,
    };
    if (planned.endsAt <= planned.startsAt) throw badRequest('The end must be after the start.');
    await reserve(scope, planned, session, sessionId);
    const after = await sessions.update(scope, sessionId, input.version, changes, session);
    if (!after) throw changedByOthers();
    await audit.append(
      {
        organizationId: org.id,
        actor: org.userId,
        action: 'session.updated',
        subjectId: sessionId,
        details: { fields: Object.keys(changes) },
      },
      session,
    );
    return toSession(after);
  });
}
