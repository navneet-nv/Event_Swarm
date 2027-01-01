import type { CreatePerson } from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { PersonModel, type PersonDoc } from './person.model.ts';

const searchText = ({ name, email }: Pick<PersonDoc, 'name' | 'email'>) =>
  `${name} ${email ?? ''}`.trim().toLowerCase();
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function insert(
  organizationId: string,
  input: CreatePerson,
  session: ClientSession,
): Promise<PersonDoc> {
  const [created] = await PersonModel.create(
    [{ ...input, organizationId, searchText: searchText(input) }],
    { session },
  );
  if (!created) throw new Error('MongoDB returned no person');
  return created.toObject();
}

export async function list(organizationId: string, q: string, page: Page): Promise<PersonDoc[]> {
  return PersonModel.find({
    organizationId,
    ...(q && { searchText: mongoose.trusted({ $regex: escapeRegex(q.toLowerCase()) }) }),
    ...startingAfter<PersonDoc>('createdAt', page.after),
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(page.limit)
    .lean<PersonDoc[]>();
}

export async function find(
  organizationId: string,
  personId: string,
  session: ClientSession | null = null,
): Promise<PersonDoc | null> {
  return PersonModel.findOne({ organizationId, _id: personId }).session(session).lean<PersonDoc>();
}

export async function findMany(
  organizationId: string,
  ids: string[],
  session: ClientSession | null = null,
): Promise<PersonDoc[]> {
  if (ids.length === 0) return [];
  return PersonModel.find({ organizationId, _id: mongoose.trusted({ $in: ids }) })
    .session(session)
    .lean<PersonDoc[]>();
}

/** Returns null when the person is not at this version any more. */
export async function update(
  before: PersonDoc,
  version: number,
  changes: Partial<Pick<PersonDoc, 'name' | 'email' | 'phone'>>,
  session: ClientSession,
): Promise<PersonDoc | null> {
  const organizationId = before.organizationId.toString();
  return PersonModel.findOneAndUpdate(
    { organizationId, _id: before._id, version },
    {
      $set: { ...changes, searchText: searchText({ ...before, ...changes }) },
      $inc: { version: 1 },
    },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<PersonDoc>();
}

export async function remove(
  organizationId: string,
  personId: string,
  session: ClientSession,
): Promise<void> {
  await PersonModel.deleteOne({ organizationId, _id: personId }, { session });
}

/**
 * Takes these people until the transaction ends, so that two events cannot book one of them for the
 * same time in the same moment. Writing to them is what makes it a lock: looking for a clash alone
 * would let both through. Returns only the ones that exist.
 */
export async function lockPeople(
  organizationId: string,
  ids: string[],
  session: ClientSession,
): Promise<PersonDoc[]> {
  if (ids.length === 0) return [];
  await PersonModel.updateMany(
    { organizationId, _id: mongoose.trusted({ $in: ids }) },
    { $inc: { bookings: 1 } },
    { session },
  );
  return findMany(organizationId, ids, session);
}
