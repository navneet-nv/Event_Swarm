import type { ClientSession } from 'mongoose';
import { AccessKeyModel, type AccessKeyDoc } from './access-key.model.ts';

export type KeyScope = { organizationId: string; eventId: string; userId: string };

export async function insert(
  values: KeyScope & Pick<AccessKeyDoc, 'name' | 'keyHash' | 'expiresAt'>,
  session: ClientSession,
): Promise<AccessKeyDoc> {
  const [created] = await AccessKeyModel.create([values], { session });
  if (!created) throw new Error('MongoDB returned no access key');
  return created.toObject();
}

export async function list(scope: KeyScope): Promise<AccessKeyDoc[]> {
  return AccessKeyModel.find(scope).sort({ _id: 1 }).lean<AccessKeyDoc[]>();
}

export async function remove(
  scope: KeyScope,
  keyId: string,
  session: ClientSession,
): Promise<boolean> {
  const { deletedCount } = await AccessKeyModel.deleteOne({ ...scope, _id: keyId }, { session });
  return deletedCount > 0;
}

/** Notes the use. An hour is precise enough, and saves a write for every call. */
export async function use(organizationId: string, keyHash: string): Promise<AccessKeyDoc | null> {
  const found = await AccessKeyModel.findOne({ organizationId, keyHash }).lean<AccessKeyDoc>();
  if (!found || found.expiresAt <= new Date()) return null;
  const isFresh = found.lastUsedAt && Date.now() - found.lastUsedAt.getTime() < 3_600_000;
  if (!isFresh) {
    await AccessKeyModel.updateOne(
      { organizationId, _id: found._id },
      { $set: { lastUsedAt: new Date() } },
    );
  }
  return found;
}
