import mongoose, { type ClientSession, type Types } from 'mongoose';
import { DoorModel, ScanModel, type DoorDoc, type ScanDoc } from './door.models.ts';

export type Scope = { organizationId: string; eventId: string };

export async function insert(
  values: Scope & Pick<DoorDoc, 'name' | 'keyHash' | 'expiresAt'>,
  session: ClientSession,
): Promise<DoorDoc> {
  const [created] = await DoorModel.create([values], { session });
  if (!created) throw new Error('MongoDB returned no door');
  return created.toObject();
}
/** Those that are still open. */
export async function list(scope: Scope): Promise<DoorDoc[]> {
  return DoorModel.find({ ...scope, closedAt: null })
    .sort({ _id: 1 })
    .lean<DoorDoc[]>();
}
export async function namesOf(scope: Scope): Promise<Map<string, string>> {
  const all = await DoorModel.find({ ...scope }).lean<DoorDoc[]>();
  return new Map(all.map(({ _id, name }) => [_id.toString(), name]));
}
export async function close(
  { organizationId, eventId }: Scope,
  doorId: string,
  session: ClientSession,
): Promise<boolean> {
  const { modifiedCount } = await DoorModel.updateOne(
    { organizationId, eventId, _id: doorId, closedAt: null },
    { $set: { closedAt: new Date() } },
    { session },
  );
  return modifiedCount > 0;
}
export async function findByKey(organizationId: string, keyHash: string): Promise<DoorDoc | null> {
  return DoorModel.findOne({ organizationId, keyHash }).lean<DoorDoc>();
}
export async function noteSeen({
  _id,
  organizationId,
}: Pick<DoorDoc, '_id' | 'organizationId'>): Promise<void> {
  await DoorModel.updateOne({ organizationId, _id }, { $set: { lastSeenAt: new Date() } });
}

export async function findScan(
  organizationId: string,
  doorId: Types.ObjectId,
  scanId: string,
  session: ClientSession,
): Promise<ScanDoc | null> {
  return ScanModel.findOne({ organizationId, doorId, scanId }).session(session).lean<ScanDoc>();
}
export async function insertScan(
  values: Omit<ScanDoc, '_id' | 'organizationId' | 'eventId'> & Scope,
  session: ClientSession,
): Promise<void> {
  await ScanModel.create([values], { session });
}
/** How many each door has let in. */
export async function countLetIn({ organizationId, eventId }: Scope): Promise<Map<string, number>> {
  const id = (text: string) => new mongoose.Types.ObjectId(text);
  const rows = await ScanModel.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { organizationId: id(organizationId), eventId: id(eventId), result: 'ok' } },
    { $group: { _id: '$doorId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map(({ _id, count }) => [_id.toString(), count]));
}
/** Somebody was let in with a ticket that had been used at another door. Newest first. */
export async function listDoubles(scope: Scope, limit: number): Promise<ScanDoc[]> {
  return ScanModel.find({ ...scope, result: 'again', wasLetIn: true })
    .sort({ at: -1 })
    .limit(limit)
    .lean<ScanDoc[]>();
}

/** For a draft event that is deleted. */
export async function removeAll(scope: Scope, session: ClientSession): Promise<void> {
  await DoorModel.deleteMany({ ...scope }, { session });
  await ScanModel.deleteMany({ ...scope }, { session });
}
