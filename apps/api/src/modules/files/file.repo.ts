import mongoose, { type ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { FileModel, type FileDoc } from './file.model.ts';

type NewFile = Pick<FileDoc, 'name' | 'type' | 'size'> & { organizationId: string; by: string };

export async function insert(values: NewFile, session: ClientSession): Promise<FileDoc> {
  const [created] = await FileModel.create([values], { session });
  if (!created) throw new Error('MongoDB returned no file');
  return created.toObject();
}

export async function find(organizationId: string, fileId: string): Promise<FileDoc | null> {
  return FileModel.findOne({ organizationId, _id: fileId }).lean<FileDoc>();
}

/** Newest first. */
export async function list(organizationId: string, page: Page): Promise<FileDoc[]> {
  return FileModel.find({
    organizationId,
    ...startingAfter<FileDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<FileDoc[]>();
}

type Changes = Partial<Pick<FileDoc, 'problem' | 'isScanned' | 'storageKey'>>;

/** Returns null when the file is not in this state any more. */
export async function move(
  { organizationId, fileId }: { organizationId: string; fileId: string },
  from: FileDoc['status'],
  to: FileDoc['status'],
  changes: Changes = {},
): Promise<FileDoc | null> {
  return FileModel.findOneAndUpdate(
    { organizationId, _id: fileId, status: from },
    { $set: { ...changes, status: to } },
    { returnDocument: 'after' },
  ).lean<FileDoc>();
}

export async function remove(
  organizationId: string,
  fileId: string,
  session: ClientSession,
): Promise<FileDoc | null> {
  return FileModel.findOneAndDelete({ organizationId, _id: fileId }, { session }).lean<FileDoc>();
}

/** For housekeeping: files that are in this state for too long. */
export async function listOlder(
  organizationId: string,
  status: FileDoc['status'],
  before: Date,
): Promise<FileDoc[]> {
  return FileModel.find({ organizationId, status, createdAt: mongoose.trusted({ $lt: before }) })
    .sort({ createdAt: 1 })
    .limit(200)
    .lean<FileDoc[]>();
}

export async function removeWaiting(organizationId: string, before: Date): Promise<void> {
  const createdAt = mongoose.trusted({ $lt: before });
  await FileModel.deleteMany({ organizationId, status: 'waiting', createdAt });
}
