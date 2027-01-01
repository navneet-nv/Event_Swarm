import type { Actor } from '@elswarm/shared';
import { Types } from 'mongoose';
import * as users from '../users/user.repo.ts';

/** An actor is a user ID, "agent:name" or "system". This finds how to call each of them. */
export async function actorNames(actors: string[]): Promise<(actor: string) => Actor> {
  const ids = [...new Set(actors)].filter((actor) => Types.ObjectId.isValid(actor));
  const found = ids.length ? await users.findMany(ids.map((id) => new Types.ObjectId(id))) : [];
  const names = new Map(found.map((user) => [user._id.toString(), user.name]));
  return (actor) => {
    if (actor === 'system') return { name: 'EL Swarm', kind: 'system' };
    if (actor.startsWith('agent:')) return { name: actor.slice('agent:'.length), kind: 'agent' };
    return { name: names.get(actor) ?? 'Deleted account', kind: 'person' };
  };
}
