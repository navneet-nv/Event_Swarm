import mongoose, { type ClientSession } from 'mongoose';
import { EVERYWHERE, stopId, StopModel, type StopDoc } from './stop-switch.model.ts';

/** The stops that count for this organisation: its own, and the one for everybody. */
export async function findFor(organizationId: string): Promise<StopDoc[]> {
  const ids = [stopId(organizationId), EVERYWHERE];
  return StopModel.find({ _id: mongoose.trusted({ $in: ids }) }).lean<StopDoc[]>();
}

/** True if this changed something. */
export async function set(
  id: string,
  stopped: boolean,
  by: string,
  session?: ClientSession,
): Promise<boolean> {
  const options = session ? { session } : {};
  if (!stopped) {
    return (await StopModel.deleteOne({ _id: id }, options)).deletedCount > 0;
  }
  const { upsertedCount } = await StopModel.updateOne(
    { _id: id },
    { $setOnInsert: { by, at: new Date() } },
    { ...options, upsert: true },
  );
  return upsertedCount > 0;
}
