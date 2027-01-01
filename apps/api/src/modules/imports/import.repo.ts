import { ROW_STATES, type ImportRowQuery, type RowState } from '@elswarm/shared';
import mongoose, { type ClientSession, type QueryFilter, type Types } from 'mongoose';
import type { Page } from '../../lib/page.ts';
import { ImportModel, ImportRowModel, type ImportDoc, type ImportRowDoc } from './import.models.ts';

/** Small, because the API may run in the same process, and everybody else waits for each part. */
const PART = 200;
type NewImport = Pick<ImportDoc, 'kind' | 'fileName'> & {
  organizationId: string;
  fileId: string;
  eventId: string | null;
  by: string;
};

export async function insert(values: NewImport, session: ClientSession): Promise<ImportDoc> {
  const [created] = await ImportModel.create([values], { session });
  if (!created) throw new Error('MongoDB returned no import');
  return created.toObject();
}

export async function find(
  organizationId: string,
  importId: string,
  session: ClientSession | null = null,
): Promise<ImportDoc | null> {
  return ImportModel.findOne({ organizationId, _id: importId }).session(session).lean<ImportDoc>();
}

type Changes = Partial<Omit<ImportDoc, '_id' | 'organizationId' | 'status' | 'createdAt'>>;

/** Returns null when it is not in this state any more. */
export async function move(
  doc: Pick<ImportDoc, '_id' | 'organizationId' | 'status' | 'round'>,
  to: ImportDoc['status'],
  changes: Changes = {},
  session?: ClientSession,
): Promise<ImportDoc | null> {
  const { _id, organizationId, status, round } = doc;
  return ImportModel.findOneAndUpdate(
    { organizationId, _id, status, round },
    { $set: { ...changes, status: to } },
    { returnDocument: 'after', ...(session && { session }) },
  ).lean<ImportDoc>();
}

/** For housekeeping: steps that should be running, but that nobody has touched since then. */
export async function listSilent(organizationId: string, since: Date): Promise<ImportDoc[]> {
  return ImportModel.find({
    organizationId,
    status: mongoose.trusted({ $in: ['reading', 'checking', 'applying', 'undoing'] }),
    updatedAt: mongoose.trusted({ $lt: since }),
  })
    .limit(100)
    .lean<ImportDoc[]>();
}

// Rows --------------------------------------------------------------------------------------------

type RowScope = { organizationId: Types.ObjectId; importId: Types.ObjectId; round: number };
export const rowsOf = (doc: ImportDoc, round = doc.rowRound): RowScope => ({
  organizationId: doc.organizationId,
  importId: doc._id,
  round,
});

export type NewRow = Pick<ImportRowDoc, 'number' | 'cells'> &
  Partial<Pick<ImportRowDoc, 'state' | 'reason' | 'value' | 'personId' | 'before'>>;

/** Writes the rows of a round. What a worker that died left behind of it goes first. */
export async function writeRows(scope: RowScope, rows: NewRow[]): Promise<void> {
  await ImportRowModel.deleteMany(scope);
  for (let at = 0; at < rows.length; at += PART) {
    await ImportRowModel.insertMany(rows.slice(at, at + PART).map((row) => ({ ...row, ...scope })));
  }
}

export async function dropOtherRounds({ round, ...scope }: RowScope): Promise<void> {
  await ImportRowModel.deleteMany({ ...scope, round: mongoose.trusted({ $ne: round }) });
}

export async function allRows(scope: RowScope, session?: ClientSession): Promise<ImportRowDoc[]> {
  return ImportRowModel.find(scope)
    .sort({ number: 1 })
    .session(session ?? null)
    .lean<ImportRowDoc[]>();
}

/** In the order of the file. The cursor is the number of the last row, as a time. */
export async function listRows(
  scope: RowScope,
  { state }: Pick<ImportRowQuery, 'state'>,
  { limit, after }: Page,
): Promise<ImportRowDoc[]> {
  const filter: QueryFilter<ImportRowDoc> = {
    ...scope,
    ...(state && { state }),
    ...(after && { number: mongoose.trusted({ $gt: after.at.getTime() }) }),
  };
  return ImportRowModel.find(filter).sort({ number: 1 }).limit(limit).lean<ImportRowDoc[]>();
}

/** The next rows that still have to be written, or to be taken back. */
export async function nextRows(
  scope: RowScope,
  done: 'applied' | null,
  limit: number,
  session: ClientSession,
): Promise<ImportRowDoc[]> {
  const written: RowState[] = ['new', 'changed'];
  const state = mongoose.trusted({ $in: written });
  return ImportRowModel.find({ ...scope, state, done })
    .sort({ number: 1 })
    .limit(limit)
    .session(session)
    .lean<ImportRowDoc[]>();
}

export async function markRows(
  scope: RowScope,
  ids: Types.ObjectId[],
  changes: Partial<Pick<ImportRowDoc, 'done' | 'state' | 'reason'>>,
  session: ClientSession,
): Promise<void> {
  if (ids.length === 0) return;
  await ImportRowModel.updateMany(
    { ...scope, _id: mongoose.trusted({ $in: ids }) },
    { $set: changes },
    { session },
  );
}

export async function countRows(
  scope: RowScope,
  session: ClientSession | null = null,
): Promise<{ states: Record<RowState, number>; kept: number }> {
  const rows = await ImportRowModel.aggregate<{
    _id: { state: RowState; done: ImportRowDoc['done'] };
    count: number;
  }>([
    { $match: { ...scope } },
    { $group: { _id: { state: '$state', done: '$done' }, count: { $sum: 1 } } },
  ]).session(session);
  const sum = (fits: (id: (typeof rows)[number]['_id']) => boolean) =>
    rows.filter(({ _id }) => fits(_id)).reduce((total, { count }) => total + count, 0);
  return {
    states: Object.fromEntries(
      ROW_STATES.map((state) => [state, sum((id) => id.state === state)]),
    ) as Record<RowState, number>,
    kept: sum(({ done }) => done === 'kept'),
  };
}
