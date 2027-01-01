import {
  IMPORT_KINDS,
  IMPORT_STATUSES,
  ROW_STATES,
  type Import,
  type RowState,
} from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type ImportDoc = Pick<
  Import,
  'kind' | 'fileName' | 'status' | 'problem' | 'header' | 'examples' | 'columns' | 'isDayFirst'
> & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  fileId: Types.ObjectId;
  eventId: Types.ObjectId | null;
  counts: Record<RowState, number>;
  kept: number;
  /** Who asked for the current step. */
  by: Types.ObjectId;
  /** Counts up with every step that somebody asks for, so that each one is a job of its own. */
  round: number;
  /** The rows that count. A check writes new ones first and then points here. */
  rowRound: number;
  /** For a schedule: the version that the import made. */
  scheduleVersion: number | null;
  doneAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const reference = (name: string) => ({ type: Schema.Types.ObjectId, ref: name });
const zero = { type: Number, default: 0 };
const importSchema = new Schema<ImportDoc>(
  {
    fileId: { ...reference('File'), required: true, immutable: true },
    fileName: { type: String, required: true, immutable: true },
    kind: { type: String, enum: IMPORT_KINDS, required: true, immutable: true },
    eventId: { ...reference('Event'), default: null, immutable: true },
    status: { type: String, enum: IMPORT_STATUSES, default: 'reading' },
    problem: { type: String, default: null },
    header: { type: [String], default: [] },
    examples: { type: [[String]], default: [] },
    columns: { type: Schema.Types.Mixed, default: {} },
    isDayFirst: { type: Boolean, default: true },
    counts: {
      type: Object.fromEntries(ROW_STATES.map((state) => [state, zero])),
      default: {},
      _id: false,
    },
    kept: zero,
    by: { ...reference('User'), required: true },
    round: { type: Number, default: 1 },
    rowRound: zero,
    scheduleVersion: { type: Number, default: null },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);
importSchema.plugin(tenantGuard);
importSchema.index({ organizationId: 1, createdAt: -1, _id: -1 });
importSchema.index({ organizationId: 1, status: 1, updatedAt: 1 });
export const ImportModel = model<ImportDoc>('Import', importSchema, 'imports');

export type PersonValue = { name: string; email: string | null; phone: string | null };
/** As text, because that is how a schedule is asked for everywhere else. */
export type SessionValue = {
  title: string;
  startsAt: string;
  endsAt: string;
  roomId: string | null;
  people: { personId: string; part: 'speaker' }[];
  audience: string;
};

export type ImportRowDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  importId: Types.ObjectId;
  round: number;
  number: number;
  cells: string[];
  state: RowState;
  reason: string | null;
  value: PersonValue | SessionValue | null;
  /** The person that this row makes or changes. Chosen before it is written, so once is enough. */
  personId: Types.ObjectId | null;
  /** How a person was before, for the undo. */
  before: (PersonValue & { version: number }) | null;
  /** What happened to it. */
  done: 'applied' | 'undone' | 'kept' | null;
  createdAt: Date;
};
const rowSchema = new Schema<ImportRowDoc>(
  {
    importId: { ...reference('Import'), required: true, immutable: true },
    round: { type: Number, required: true, immutable: true },
    number: { type: Number, required: true, immutable: true },
    cells: { type: [String], required: true, immutable: true },
    state: { type: String, enum: ROW_STATES, default: 'new' },
    reason: { type: String, default: null },
    value: { type: Schema.Types.Mixed, default: null, immutable: true },
    personId: { ...reference('Person'), default: null, immutable: true },
    before: { type: Schema.Types.Mixed, default: null, immutable: true },
    done: { type: String, default: null },
  },
  { timestamps: { updatedAt: false }, minimize: false },
);
rowSchema.plugin(tenantGuard);
rowSchema.index({ organizationId: 1, importId: 1, round: 1, number: 1 });
// Names and addresses are kept no longer than an undo can need them
rowSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });
export const ImportRowModel = model<ImportRowDoc>('ImportRow', rowSchema, 'import_rows');
