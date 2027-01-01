import type { PageQuery } from '@elswarm/shared';
import mongoose, { type QueryFilter } from 'mongoose';
import { decodeCursor, encodeCursor, type Cursor } from './cursor.ts';

export type Page = { limit: number; after?: Cursor | undefined };
type Direction = 'up' | 'down';

/**
 * Continues after the last row of the page before, also when several have the same time. Use it with
 * a sort by this field and then by _id, both in the same direction.
 */
export function startingAfter<Doc>(
  field: keyof Doc & string,
  after: Cursor | undefined,
  direction: Direction = 'up',
): QueryFilter<Doc> {
  if (!after) return {};
  const beyond = (value: unknown) =>
    mongoose.trusted(direction === 'up' ? { $gt: value } : { $lt: value });
  const filter = {
    $or: [
      { [field]: beyond(after.at) },
      { [field]: after.at, _id: beyond(new mongoose.Types.ObjectId(after.id)) },
    ],
  };
  return filter;
}

/** Reads one page and says where the next one starts. */
export async function readPage<Doc extends { _id: { toString(): string } }>(
  { limit, cursor }: PageQuery,
  timeOf: (doc: Doc) => Date,
  read: (page: Page) => Promise<Doc[]>,
): Promise<{ docs: Doc[]; nextCursor: string | null }> {
  // One more than asked for shows whether there is a next page
  const found = await read({ limit: limit + 1, after: cursor ? decodeCursor(cursor) : undefined });
  const docs = found.slice(0, limit);
  const last = found.length > limit ? docs.at(-1) : undefined;
  return {
    docs,
    nextCursor: last ? encodeCursor({ at: timeOf(last), id: last._id.toString() }) : null,
  };
}
