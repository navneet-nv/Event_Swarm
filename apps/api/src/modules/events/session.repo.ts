import mongoose, { type ClientSession } from 'mongoose';
import { RoomModel, SessionModel, type RoomDoc, type SessionDoc } from './event.models.ts';
import { startingAfter, type Page } from './event.repo.ts';

type Scope = { organizationId: string; eventId: string };

/**
 * Takes the room until the transaction ends. Writing to the room is what makes this a lock: when two
 * transactions do it at once, MongoDB stops one of them and runs it again, and then it sees the
 * session the other one saved. Only looking for a clash would let both through.
 * Returns null for a room that is not part of this event.
 */
export async function lockRoom(
  { organizationId, eventId }: Scope,
  roomId: string,
  session: ClientSession,
): Promise<RoomDoc | null> {
  return RoomModel.findOneAndUpdate(
    { organizationId, eventId, _id: roomId },
    { $inc: { bookings: 1 } },
    { session, returnDocument: 'after' },
  ).lean<RoomDoc>();
}

/** A published session in this room that overlaps these times. Back to back is not an overlap. */
export async function findClash(
  { organizationId }: Scope,
  booking: { roomId: string; startsAt: Date; endsAt: Date; exceptId?: string | undefined },
  session: ClientSession,
): Promise<SessionDoc | null> {
  const { roomId, startsAt, endsAt, exceptId } = booking;
  return SessionModel.findOne({
    organizationId,
    roomId,
    status: 'published',
    startsAt: mongoose.trusted({ $lt: endsAt }),
    endsAt: mongoose.trusted({ $gt: startsAt }),
    ...(exceptId && { _id: mongoose.trusted({ $ne: new mongoose.Types.ObjectId(exceptId) }) }),
  })
    .session(session)
    .lean<SessionDoc>();
}

export async function insert(
  scope: Scope,
  values: Pick<SessionDoc, 'title' | 'startsAt' | 'endsAt' | 'status'> & { roomId: string | null },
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

export async function list({ organizationId, eventId }: Scope, page: Page): Promise<SessionDoc[]> {
  return SessionModel.find({ organizationId, eventId, ...startingAfter(page.after) })
    .sort({ startsAt: 1, _id: 1 })
    .limit(page.limit)
    .lean<SessionDoc[]>();
}

/** Returns null when the session is not at this version any more. */
export async function update(
  { organizationId, eventId }: Scope,
  sessionId: string,
  version: number,
  changes: Record<string, unknown>,
  session: ClientSession,
): Promise<SessionDoc | null> {
  return SessionModel.findOneAndUpdate(
    { organizationId, eventId, _id: sessionId, version },
    { $set: changes, $inc: { version: 1 } },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<SessionDoc>();
}
