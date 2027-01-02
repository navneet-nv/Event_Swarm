import { CALL_RESULTS, CALL_STATUSES, type CallList, type StartCalls } from '@elswarm/shared';
import type { Call } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export const CALL_LIST_STATUSES = ['calling', 'finished', 'stopped'] as const;

/** One approved proposal: the same words and the same question for several people. */
export type CallListDoc = Pick<StartCalls, 'say' | 'question' | 'language'> & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  status: CallList['status'];
  by: Types.ObjectId;
  /** When a worker last looked after it. */
  touchedAt: Date;
  createdAt: Date;
};
const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
const listSchema = new Schema<CallListDoc>(
  {
    eventId: reference('Event'),
    say: { type: String, required: true, immutable: true },
    question: { type: String, default: '', immutable: true },
    language: { type: String, required: true, immutable: true },
    status: { type: String, enum: CALL_LIST_STATUSES, default: 'calling' },
    by: reference('User'),
    touchedAt: { type: Date, required: true },
  },
  { timestamps: { updatedAt: false } },
);
listSchema.plugin(tenantGuard);
listSchema.index({ organizationId: 1, status: 1, touchedAt: 1 });
listSchema.index({ organizationId: 1, eventId: 1, createdAt: -1, _id: -1 });
export const CallListModel = model<CallListDoc>('CallList', listSchema, 'call_lists');

/** One call to one person, with a state of its own. Its ID is also the ID of the conversation. */
export type CallDoc = Pick<Call, 'name' | 'status' | 'result' | 'note' | 'problem'> & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  listId: Types.ObjectId;
  personId: Types.ObjectId;
  /** As it was when the call was approved. */
  phone: string;
  attempts: number;
  /** Not before this time, when the service asked us to wait. */
  notBefore: Date;
  /** When the state last changed. */
  changedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  providerId: string | null;
};
const callSchema = new Schema<CallDoc>({
  eventId: reference('Event'),
  listId: reference('CallList'),
  personId: reference('Person'),
  name: { type: String, required: true, immutable: true },
  phone: { type: String, default: '', immutable: true },
  status: { type: String, enum: CALL_STATUSES, required: true },
  result: { type: String, enum: [...CALL_RESULTS, null], default: null },
  note: { type: String, default: null },
  problem: { type: String, default: null },
  attempts: { type: Number, default: 0 },
  notBefore: { type: Date, default: () => new Date(0) },
  changedAt: { type: Date, required: true },
  answeredAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  providerId: { type: String, default: null },
});
callSchema.plugin(tenantGuard);
// Nobody is in one list twice, whatever the code does
callSchema.index({ organizationId: 1, listId: 1, personId: 1 }, { unique: true });
callSchema.index({ organizationId: 1, personId: 1 });
callSchema.index({ organizationId: 1, listId: 1, status: 1, notBefore: 1, _id: 1 });
export const CallModel = model<CallDoc>('Call', callSchema, 'calls');
