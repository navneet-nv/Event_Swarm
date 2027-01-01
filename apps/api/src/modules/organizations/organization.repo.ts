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

export async function findById(id: string): Promise<OrganizationDoc | null> {
  return OrganizationModel.findOne({ _id: id }).lean<OrganizationDoc>();
}
