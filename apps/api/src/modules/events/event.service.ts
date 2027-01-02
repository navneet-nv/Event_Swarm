import type {
  CopyEvent,
  CreateEvent,
  CreateRoom,
  Event,
  PageQuery,
  Room,
  UpdateEvent,
  UpdateRoom,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { addSessions } from '../schedule/schedule.service.ts';
import * as sessions from '../schedule/session.repo.ts';
import { insertAddress, makeSlug } from './address.ts';
import { copyEvent as copy } from './copy-event.ts';
import type { EventDoc, RoomDoc } from './event.models.ts';
import * as events from './event.repo.ts';
import { removeEvent, requireRemovable } from './remove-event.ts';
import { PLANS, planSessions } from './templates.ts';

const toEvent = (doc: EventDoc): Event => ({
  id: doc._id.toString(),
  name: doc.name,
  timezone: doc.timezone,
  startsAt: doc.startsAt.toISOString(),
  endsAt: doc.endsAt.toISOString(),
  // Events from before this field have none
  about: doc.about ?? '',
  status: doc.status,
  slug: doc.slug ?? null,
  version: doc.version,
  scheduleVersion: doc.scheduleVersion,
});
const toRoom = (doc: RoomDoc): Room => ({
  id: doc._id.toString(),
  name: doc.name,
  capacity: doc.capacity,
});

export async function createEvent(
  org: OrgContext,
  { template, ...input }: CreateEvent,
): Promise<Event> {
  return inTransaction(async (session) => {
    const created = await events.insertEvent(org.id, input, session);
    const eventId = created._id.toString();
    await audit.record(org, 'event.created', eventId, session, template && { template });
    if (!template) return toEvent(created);
    const roomIds: string[] = [];
    for (const name of PLANS[template].rooms) {
      const room = await events.insertRoom(org.id, eventId, { name, capacity: null }, session);
      roomIds.push(room._id.toString());
    }
    const plan = planSessions(template, created, roomIds);
    if (plan.length > 0) await addSessions(org, eventId, plan, session);
    return toEvent((await events.findEvent(org.id, eventId, session)) ?? created);
  });
}

export async function copyEvent(
  org: OrgContext,
  eventId: string,
  input: CopyEvent,
  jobs: JobSender,
): Promise<Event> {
  const copied = await copy(org, eventId, input);
  const newId = copied._id.toString();
  await jobs.addOrLater('articles.embed', {
    organizationId: org.id,
    eventId: newId,
    at: Date.now(),
  });
  return toEvent(copied);
}

export async function listEvents(org: OrgContext, query: PageQuery) {
  const { docs, nextCursor } = await readPage(
    query,
    (doc: EventDoc) => doc.startsAt,
    (page) => events.listEvents(org.id, page),
  );
  return { data: docs.map(toEvent), nextCursor };
}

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
  const changes: Partial<EventDoc> = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.timezone !== undefined && { timezone: input.timezone }),
    ...(input.about !== undefined && { about: input.about }),
    ...(input.status !== undefined && { status: input.status }),
    ...(input.startsAt !== undefined && { startsAt: new Date(input.startsAt) }),
    ...(input.endsAt !== undefined && { endsAt: new Date(input.endsAt) }),
  };
  return inTransaction(async (session) => {
    const before = await events.findEvent(org.id, eventId, session);
    if (!before) throw notFound();
    const { startsAt, endsAt } = { ...before, ...changes };
    if (endsAt <= startsAt) throw badRequest('The end must be after the start.');
    if (changes.status === 'published' && !before.slug) {
      changes.slug = makeSlug(changes.name ?? before.name);
      await insertAddress(changes.slug, org.id, eventId, session);
    }
    const after = await events.updateEvent(org.id, eventId, input.version, changes, session);
    if (!after) throw changedByOthers();
    await audit.record(org, 'event.updated', eventId, session, {
      fields: Object.keys(changes).filter((field) => field !== 'slug'),
    });
    return toEvent(after);
  });
}

/** With everything that belongs to it. Only a draft: a public event is archived instead. */
export async function deleteEvent(org: OrgContext, eventId: string): Promise<void> {
  await inTransaction(async (session) => {
    const event = await events.lockSchedule(org.id, eventId, session);
    if (!event) throw notFound();
    if (event.status !== 'draft') {
      throw conflict(
        'event-not-draft',
        'Only a draft can be deleted. Archive this event, or make it a draft first.',
      );
    }
    const scope = { organizationId: org.id, eventId };
    await requireRemovable(scope, session);
    await removeEvent(scope, session);
    await audit.record(org, 'event.deleted', eventId, session, { name: event.name });
  });
}

async function withUniqueName<T>(name: string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('room-exists', `This event already has a room called “${name ?? ''}”.`);
  }
}

export async function createRoom(
  org: OrgContext,
  eventId: string,
  input: CreateRoom,
): Promise<Room> {
  return withUniqueName(input.name, () =>
    inTransaction(async (session) => {
      if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
      const created = await events.insertRoom(org.id, eventId, input, session);
      await audit.record(org, 'room.created', created._id, session);
      return toRoom(created);
    }),
  );
}

export async function listRooms(org: OrgContext, eventId: string): Promise<Room[]> {
  await getEvent(org, eventId);
  return (await events.listRooms(org.id, eventId)).map(toRoom);
}

export async function updateRoom(
  org: OrgContext,
  eventId: string,
  roomId: string,
  input: UpdateRoom,
): Promise<Room> {
  const changes = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
  return withUniqueName(input.name, () =>
    inTransaction(async (session) => {
      const after = await events.updateRoom(org.id, eventId, roomId, changes, session);
      if (!after) throw notFound();
      await audit.record(org, 'room.updated', roomId, session, { fields: Object.keys(changes) });
      return toRoom(after);
    }),
  );
}

/** Refused while sessions are in it: they would lose their place without anybody noticing. */
export async function deleteRoom(org: OrgContext, eventId: string, roomId: string): Promise<void> {
  await inTransaction(async (session) => {
    // The same lock as for sessions, so that none can move in while the room goes
    if (!(await events.lockSchedule(org.id, eventId, session))) throw notFound();
    const room = await events.findRoom(org.id, eventId, roomId, session);
    if (!room) throw notFound();
    const count = await sessions.countInRoom(org.id, roomId, session);
    if (count > 0) {
      throw conflict(
        'room-in-use',
        `${room.name} has ${count === 1 ? 'a session' : `${count} sessions`}. Move them first.`,
      );
    }
    await events.deleteRoom(org.id, eventId, roomId, session);
    await audit.record(org, 'room.deleted', roomId, session, { name: room.name });
  });
}
