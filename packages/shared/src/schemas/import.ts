import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { IdSchema, PageQuerySchema } from './event.ts';

export const IMPORT_KINDS = ['people', 'schedule'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** What a column can be. The first ones are needed, the others are not. */
export const IMPORT_FIELDS = {
  people: [
    { name: 'name', label: 'Name', isNeeded: true },
    { name: 'email', label: 'Email address', isNeeded: false },
    { name: 'phone', label: 'Phone', isNeeded: false },
  ],
  schedule: [
    { name: 'title', label: 'Title', isNeeded: true },
    { name: 'day', label: 'Day', isNeeded: true },
    { name: 'start', label: 'Start', isNeeded: true },
    { name: 'end', label: 'End', isNeeded: true },
    { name: 'room', label: 'Room', isNeeded: false },
    { name: 'people', label: 'Speakers', isNeeded: false },
    { name: 'audience', label: 'Who it is for', isNeeded: false },
  ],
} as const satisfies Record<
  ImportKind,
  readonly { name: string; label: string; isNeeded: boolean }[]
>;

export const IMPORT_STATUSES = [
  'reading',
  /** Waits for a person to say which column is which. */
  'matching',
  'checking',
  /** Waits for a person to say yes. Nothing was written so far. */
  'checked',
  'applying',
  'done',
  'undoing',
  'undone',
  'failed',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const ROW_STATES = ['new', 'changed', 'same', 'duplicate', 'broken'] as const;
export type RowState = (typeof ROW_STATES)[number];

export const CreateImportSchema = z
  .strictObject({
    fileId: IdSchema,
    kind: z.enum(IMPORT_KINDS),
    /** For a schedule: the event that it belongs to. */
    eventId: IdSchema.nullable().default(null),
  })
  .refine(({ kind, eventId }) => (kind === 'schedule') === (eventId !== null), {
    path: ['eventId'],
    message: 'A schedule belongs to an event, and people do not',
  });
export type CreateImport = z.infer<typeof CreateImportSchema>;

const columns = z.record(z.string().max(30), z.number().int().min(0).max(60));
export const CheckImportSchema = z.strictObject({
  /** The number of the column for each field, starting at 0. */
  columns,
  /** Is 03/04/2027 the 3rd of April (true) or the 4th of March? */
  isDayFirst: z.boolean().default(true),
});
export type CheckImport = z.infer<typeof CheckImportSchema>;

const count = z.number().int().min(0);
export const ImportSchema = z.strictObject({
  id: z.string(),
  kind: z.enum(IMPORT_KINDS),
  eventId: z.string().nullable(),
  fileName: z.string(),
  status: z.enum(IMPORT_STATUSES),
  problem: z.string().nullable(),
  /** The names of the columns, and the first rows below them. */
  header: z.array(z.string()),
  examples: z.array(z.array(z.string())),
  /** What was chosen, or before that our suggestion. */
  columns,
  isDayFirst: z.boolean(),
  counts: z.strictObject({
    new: count,
    changed: count,
    same: count,
    duplicate: count,
    broken: count,
  }),
  /** After an undo: how many could not be taken back, because they are used by now. */
  kept: count,
  /** Until when it can be undone. null when it cannot. */
  undoUntil: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Import = z.infer<typeof ImportSchema>;

export const ImportRowSchema = z.strictObject({
  id: z.string(),
  /** The line of the table, where 1 is the first one below the names. */
  number: z.number().int(),
  cells: z.array(z.string()),
  state: z.enum(ROW_STATES),
  /** Why it is broken or a duplicate, or what would change. */
  reason: z.string().nullable(),
});
export type ImportRow = z.infer<typeof ImportRowSchema>;
export const ImportRowPageSchema = PaginatedSchema(ImportRowSchema);
export const ImportRowQuerySchema = PageQuerySchema.extend({
  state: z.enum(ROW_STATES).optional(),
});
export type ImportRowQuery = z.infer<typeof ImportRowQuerySchema>;
