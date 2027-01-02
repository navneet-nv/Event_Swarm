import { RUN_STATUSES, VISITOR_RUN_DAYS, type Run, type RunEvent } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

/** An event before it has its number. */
export type NewRunEvent = RunEvent extends infer Event
  ? Event extends RunEvent
    ? Omit<Event, 'n' | 'at'>
    : never
  : never;
export type StoredRunEvent = NewRunEvent & { n: number; at: Date };

export type RunDoc = Pick<Run, 'channel' | 'text' | 'status'> & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  /** Who asked: somebody who organises the event, a visitor without an account, or a person on the phone. */
  audience: 'organizer' | 'visitor' | 'callee';
  conversationId: Types.ObjectId;
  /** A user, or the ID of a visit or of a call. */
  by: Types.ObjectId;
  events: StoredRunEvent[];
  /** What the person really heard or read. Shorter than the answer when they interrupted it. */
  answer: string | null;
  /** Milliseconds from the question to the first word, or to the first sound when it was spoken. */
  firstMs: number | null;
  promptVersion: string;
  model: string;
  /** For finding runs whose process died. */
  touchedAt: Date;
  createdAt: Date;
};

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
const runSchema = new Schema<RunDoc>(
  {
    eventId: reference('Event'),
    audience: {
      type: String,
      enum: ['organizer', 'visitor', 'callee'],
      default: 'organizer',
      immutable: true,
    },
    conversationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    by: reference('User'),
    channel: { type: String, enum: ['text', 'voice'], required: true, immutable: true },
    text: { type: String, required: true, immutable: true },
    status: { type: String, enum: RUN_STATUSES, default: 'running' },
    events: { type: [Schema.Types.Mixed], default: [] } as never,
    answer: { type: String, default: null },
    firstMs: { type: Number, default: null },
    promptVersion: { type: String, required: true, immutable: true },
    model: { type: String, required: true, immutable: true },
    touchedAt: { type: Date, required: true },
  },
  { timestamps: { updatedAt: false } },
);
runSchema.plugin(tenantGuard);
runSchema.index({ organizationId: 1, eventId: 1, by: 1, createdAt: -1, _id: -1 });
runSchema.index({ organizationId: 1, conversationId: 1, createdAt: -1, _id: -1 });
runSchema.index({ organizationId: 1, eventId: 1, audience: 1, createdAt: -1 });
runSchema.index({ organizationId: 1, status: 1, touchedAt: 1 });
// What visitors write and people say on the phone can be anything, so it is not kept for longer than needed
runSchema.index(
  { createdAt: 1 },
  {
    expireAfterSeconds: VISITOR_RUN_DAYS * 24 * 60 * 60,
    partialFilterExpression: { audience: { $in: ['visitor', 'callee'] } },
  },
);
export const RunModel = model<RunDoc>('Run', runSchema, 'agent_runs');

/** Tokens of an organisation on one day in UTC, for each model. */
export type UsageDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  day: string;
  audience: RunDoc['audience'];
  model: string;
  input: number;
  output: number;
  calls: number;
};
const counter = { type: Number, default: 0 };
const usageSchema = new Schema<UsageDoc>({
  day: { type: String, required: true },
  audience: { type: String, required: true },
  model: { type: String, required: true },
  input: counter,
  output: counter,
  calls: counter,
});
usageSchema.plugin(tenantGuard);
usageSchema.index({ organizationId: 1, day: 1, audience: 1, model: 1 }, { unique: true });
export const UsageModel = model<UsageDoc>('AiUsage', usageSchema, 'ai_usage');
