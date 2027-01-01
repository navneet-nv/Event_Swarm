import mongoose, { type ClientSession, type Types } from 'mongoose';
import { OrganizationModel, type OrganizationDoc } from './organization.model.ts';

export async function insert(name: string, session: ClientSession): Promise<OrganizationDoc> {
  const [created] = await OrganizationModel.create([{ name }], { session });
  if (!created) throw new Error('MongoDB returned no organisation');
  return created.toObject();
}

export async function findMany(ids: Types.ObjectId[]): Promise<OrganizationDoc[]> {
  return OrganizationModel.find({ _id: mongoose.trusted({ $in: ids }) }).lean<OrganizationDoc[]>();
}

/** For jobs that look after everybody. Nothing that answers a request may use it. */
export async function listIds(): Promise<string[]> {
  const found = await OrganizationModel.find({}, { _id: 1 }).sort({ _id: 1 });
  return found.map(({ _id }) => _id.toString());
}

export async function findById(id: string): Promise<OrganizationDoc | null> {
  return OrganizationModel.findOne({ _id: id }).lean<OrganizationDoc>();
}

/**
 * Makes changes to who belongs to an organisation wait for each other, until the transaction ends.
 * It has to be the first thing in the transaction. Without it two owners could remove each other at
 * the same moment: each would still see the other one, and nobody would be left.
 */
export async function lockMembers(
  id: string,
  session: ClientSession,
): Promise<OrganizationDoc | null> {
  return OrganizationModel.findOneAndUpdate(
    { _id: id },
    { $inc: { memberChanges: 1 } },
    { session, returnDocument: 'after' },
  ).lean<OrganizationDoc>();
}
