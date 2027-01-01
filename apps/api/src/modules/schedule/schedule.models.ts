import { PARTS, SESSION_STATUSES, type Part, type Session } from '@elswarm/shared';
import { model, Schema, type SchemaDefinition, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

/** What a session says. Also what every version of the schedule keeps. */
export type SessionContent = {
  title: string;
  roomId: Types.ObjectId | null;
  startsAt: Date;
  endsAt: Date;
  status: Session['status'];
  people: { personId: Types.ObjectId; part: Part }[];
  audience: string;
};
export type SessionDoc = SessionContent & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  version: number;
};

const ref = (name: string) => ({ type: Schema.Types.ObjectId, ref: name });
const content: SchemaDefinition<SessionContent> = {
  roomId: { ...ref('Room'), default: null },
  title: { type: String, required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  status: { type: String, enum: SESSION_STATUSES, default: 'draft' },
  people: {
    type: [
      new Schema(
        {
          personId: { ...ref('Person'), required: true },
          part: { type: String, enum: PARTS, required: true },
        },
        { _id: false },
      ),
    ],
    default: [],
  },
  audience: { type: String, default: '' },
};

const sessionSchema = new Schema<SessionDoc>(
  {
    eventId: { ...ref('Event'), required: true, immutable: true },
    ...content,
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
sessionSchema.plugin(tenantGuard);
sessionSchema.index({ organizationId: 1, eventId: 1, startsAt: 1, _id: 1 });
sessionSchema.index({ organizationId: 1, roomId: 1, startsAt: 1 });
sessionSchema.index({ organizationId: 1, 'people.personId': 1, startsAt: 1 });
export const SessionModel = model<SessionDoc>('Session', sessionSchema, 'sessions');

export type Snapshot = SessionContent & { version: number };
export type RevisionDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  number: number;
  by: Types.ObjectId;
  at: Date;
  /** null before = it was new; null after = it was deleted. */
  changes: { sessionId: Types.ObjectId; before: Snapshot | null; after: Snapshot | null }[];
  restoredFrom: number | null;
};

const snapshot = {
  type: new Schema<Snapshot>({ ...content, version: { type: Number } }, { _id: false }),
  default: null,
};
const revisionSchema = new Schema<RevisionDoc>({
  eventId: { ...ref('Event'), required: true, immutable: true },
  number: { type: Number, required: true, immutable: true },
  by: { ...ref('User'), required: true, immutable: true },
  at: { type: Date, required: true, immutable: true },
  changes: [
    new Schema(
      { sessionId: { ...ref('Session'), required: true }, before: snapshot, after: snapshot },
      { _id: false },
    ),
  ],
  restoredFrom: { type: Number, default: null, immutable: true },
});
revisionSchema.plugin(tenantGuard);
revisionSchema.index({ organizationId: 1, eventId: 1, number: 1 }, { unique: true });
/** One numbered change to the schedule. All of them together are its whole history. */
export const RevisionModel = model<RevisionDoc>('Revision', revisionSchema, 'schedule_revisions');
