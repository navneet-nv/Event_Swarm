import type { Me } from '@elswarm/shared';
import type { AuthProfile } from '../../auth/auth-provider.ts';
import { notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import * as userRepo from './user.repo.ts';

/** Finds our user for a Clerk user, creating the user on their first request. */
export async function ensureUser(
  clerkUserId: string,
  fetchProfile: () => Promise<AuthProfile>,
): Promise<userRepo.UserRef> {
  const existing = await userRepo.findByClerkUserId(clerkUserId);
  if (existing) return existing;

  const profile = await fetchProfile();
  try {
    return await userRepo.upsertByClerkUserId(clerkUserId, profile);
  } catch (error) {
    // A parallel first request inserted the same user a moment earlier
    if (!isDuplicateKey(error)) throw error;
    const winner = await userRepo.findByClerkUserId(clerkUserId);
    if (!winner) throw error;
    return winner;
  }
}

export async function getMe(userId: string): Promise<Me> {
  const user = await userRepo.findById(userId);
  if (!user) throw notFound('Your account was not found.');
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    createdAt: user.createdAt.toISOString(),
  };
}
