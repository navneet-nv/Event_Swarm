import mongoose, { type Types } from 'mongoose';
import type { AuthProfile } from '../../auth/auth-provider.ts';
import { UserModel, type UserDoc } from './user.model.ts';

export type UserRef = { id: string; isDeleted: boolean };

const toRef = (user: Pick<UserDoc, '_id' | 'deletionRequestedAt'>): UserRef => ({
  id: user._id.toString(),
  isDeleted: user.deletionRequestedAt !== undefined,
});

export async function findByClerkUserId(clerkUserId: string): Promise<UserRef | null> {
  const user = await UserModel.findOne({ clerkUserId }, { deletionRequestedAt: 1 }).lean<UserDoc>();
  return user ? toRef(user) : null;
}

/** Atomic insert-if-missing, so two first requests at the same time still make one user. */
export async function upsertByClerkUserId(
  clerkUserId: string,
  profile: AuthProfile,
): Promise<UserRef> {
  const user = await UserModel.findOneAndUpdate(
    { clerkUserId },
    { $setOnInsert: { email: profile.email, name: profile.name } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean<UserDoc>();
  return toRef(user);
}

export async function findById(userId: string): Promise<UserDoc | null> {
  return UserModel.findOne({ _id: userId }).lean<UserDoc>();
}

export async function findMany(ids: Types.ObjectId[]): Promise<UserDoc[]> {
  return UserModel.find({ _id: mongoose.trusted({ $in: ids }) }).lean<UserDoc[]>();
}
