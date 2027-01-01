import { z } from 'zod';
import { badRequest } from './errors.ts';

/** Where a page ended: a time the list is sorted by, and the ID for ties at the same time. */
export type Cursor = { at: Date; id: string };

const CursorSchema = z.strictObject({
  at: z.iso.datetime(),
  _id: z.string().regex(/^[0-9a-f]{24}$/),
});

export function encodeCursor({ at, id }: Cursor): string {
  return Buffer.from(JSON.stringify({ at, _id: id })).toString('base64url');
}

/** Cursors come back from the client, so a broken one is a 400, never a crash. */
export function decodeCursor(value: string): Cursor {
  try {
    const json: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    const { at, _id } = CursorSchema.parse(json);
    return { at: new Date(at), id: _id };
  } catch {
    throw badRequest('The page cursor is not valid. Start again from the first page.');
  }
}
