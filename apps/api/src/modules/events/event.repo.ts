import type { CreateEvent, CreateRoom } from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import type { Cursor } from '../../lib/cursor.ts';
import { EventModel, RoomModel, type EventDoc, type RoomDoc } from './event.models.ts';

export type Page = { limit: number; after?: Cursor | undefined };

/** Continues after the last row of the page before, also when several start at the same time. */
export const startingAfter = (after: Cursor | undefined) =>
  after
    ? {
        $or: [
          { startsAt: mongoose.trusted({ $gt: after.at }) },
          {
            startsAt: after.at,
            _id: mongoose.trusted({ $gt: new mongoose.Types.ObjectId(after.id) }),
          },
        ],
      }
    : {};

export async function insertEvent(
  organizationId: string,
  input: CreateEvent,
  session: ClientSession,
): Promise<EventDoc> {
  const [created] = await EventModel.create([{ ...input, organizationId }], { session });
  if (!created) throw new Error('MongoDB returned no event');
  return created.toObject();
}

export async function listEvents(organizationId: string, page: Page): Promise<EventDoc[]> {
  return EventModel.find({ organizationId, ...startingAfter(page.after) })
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

export async function listRooms(organizationId: string, eventId: string): Promise<RoomDoc[]> {
  return RoomModel.find({ organizationId, eventId }).sort({ name: 1 }).limit(200).lean<RoomDoc[]>();
}
