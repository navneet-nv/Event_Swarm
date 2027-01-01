import type { CreatePerson } from '@elswarm/shared';
import mongoose, { type ClientSession, type Types } from 'mongoose';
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

export async function findByEmails(
  organizationId: string,
  emails: string[],
  session: ClientSession | null = null,
): Promise<PersonDoc[]> {
  if (emails.length === 0) return [];
  return PersonModel.find({ organizationId, email: mongoose.trusted({ $in: emails }) })
    .session(session)
    .lean<PersonDoc[]>();
}

/** People without an address who have one of these names. */
export async function findWithoutEmail(
  organizationId: string,
  names: string[],
): Promise<PersonDoc[]> {
  if (names.length === 0) return [];
  const name = mongoose.trusted({ $in: names });
  return PersonModel.find({ organizationId, email: null, name }).lean<PersonDoc[]>();
}

/** Whoever is called exactly like one of these, in any letters, or has it as their address. */
export async function findByNameOrEmail(
  organizationId: string,
  wanted: string[],
): Promise<PersonDoc[]> {
  if (wanted.length === 0) return [];
  // searchText is the name, a space and the address
  const patterns = wanted.map((text) => {
    const words = escapeRegex(text.toLowerCase());
    return new RegExp(text.includes('@') ? `(^| )${words}$` : `^${words}($| )`);
  });
  return PersonModel.find({
    organizationId,
    searchText: mongoose.trusted({ $in: patterns }),
  }).lean<PersonDoc[]>();
}

type NewPerson = CreatePerson & { _id: Types.ObjectId };
export async function insertMany(
  organizationId: string,
  list: NewPerson[],
  session: ClientSession,
): Promise<void> {
  if (list.length === 0) return;
  await PersonModel.insertMany(
    list.map((person) => ({ ...person, organizationId, searchText: searchText(person) })),
    { session },
  );
}

export async function removeMany(
  organizationId: string,
  ids: Types.ObjectId[],
  session: ClientSession,
): Promise<void> {
  if (ids.length === 0) return;
  await PersonModel.deleteMany(
    { organizationId, _id: mongoose.trusted({ $in: ids }) },
    { session },
  );
}
