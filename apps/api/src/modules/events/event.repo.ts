import type { CreateEvent, CreateRoom, UpdateRoom } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { EventModel, RoomModel, type EventDoc, type RoomDoc } from './event.models.ts';

export async function insertEvent(
  organizationId: string,
  input: Omit<CreateEvent, 'template'> & { about?: string },
  session: ClientSession,
): Promise<EventDoc> {
  const [created] = await EventModel.create([{ ...input, organizationId }], { session });
  if (!created) throw new Error('MongoDB returned no event');
  return created.toObject();
}

export async function listEvents(organizationId: string, page: Page): Promise<EventDoc[]> {
  return EventModel.find({ organizationId, ...startingAfter<EventDoc>('startsAt', page.after) })
    .sort({ startsAt: 1, _id: 1 })
    .limit(page.limit)
    .lean<EventDoc[]>();
}

export async function findEvent(
  organizationId: string,
  eventId: string,
  session: ClientSession | null = null,
): Promise<EventDoc | null> {
  return EventModel.findOne({ organizationId, _id: eventId }).session(session).lean<EventDoc>();
}

/** Returns null when the event is not at this version any more. */
export async function updateEvent(
  organizationId: string,
  eventId: string,
  version: number,
  changes: Partial<EventDoc>,
  session: ClientSession,
): Promise<EventDoc | null> {
  return EventModel.findOneAndUpdate(
    { organizationId, _id: eventId, version },
    { $set: changes, $inc: { version: 1 } },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<EventDoc>();
}

/**
 * Makes changes to the schedule of one event wait for each other until the transaction ends, and
 * gives this one its number. Two sessions could otherwise take one room at the same moment: each
 * would look, see it free, and save. With `expected` it returns null if the schedule has moved on.
 */
export async function lockSchedule(
  organizationId: string,
  eventId: string,
  session: ClientSession,
  expected?: number,
): Promise<EventDoc | null> {
  return EventModel.findOneAndUpdate(
    { organizationId, _id: eventId, ...(expected !== undefined && { scheduleVersion: expected }) },
    { $inc: { scheduleVersion: 1 } },
    { session, returnDocument: 'after' },
  ).lean<EventDoc>();
}

export async function deleteEvent(
  organizationId: string,
  eventId: string,
  session: ClientSession,
): Promise<void> {
  await RoomModel.deleteMany({ organizationId, eventId }, { session });
  await EventModel.deleteOne({ organizationId, _id: eventId }, { session });
}

export async function insertRoom(
  organizationId: string,
  eventId: string,
  input: CreateRoom,
  session: ClientSession,
): Promise<RoomDoc> {
  const [created] = await RoomModel.create([{ ...input, organizationId, eventId }], { session });
  if (!created) throw new Error('MongoDB returned no room');
  return created.toObject();
}

export async function listRooms(
  organizationId: string,
  eventId: string,
  session: ClientSession | null = null,
): Promise<RoomDoc[]> {
  return RoomModel.find({ organizationId, eventId })
    .sort({ name: 1 })
    .limit(200)
    .session(session)
    .lean<RoomDoc[]>();
}

export async function findRoom(
  organizationId: string,
  eventId: string,
  roomId: string,
  session: ClientSession,
): Promise<RoomDoc | null> {
  return RoomModel.findOne({ organizationId, eventId, _id: roomId })
    .session(session)
    .lean<RoomDoc>();
}

export async function updateRoom(
  organizationId: string,
  eventId: string,
  roomId: string,
  changes: UpdateRoom,
  session: ClientSession,
): Promise<RoomDoc | null> {
  return RoomModel.findOneAndUpdate(
    { organizationId, eventId, _id: roomId },
    { $set: changes },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<RoomDoc>();
}

export async function deleteRoom(
  organizationId: string,
  eventId: string,
  roomId: string,
  session: ClientSession,
): Promise<void> {
  await RoomModel.deleteOne({ organizationId, eventId, _id: roomId }, { session });
}
