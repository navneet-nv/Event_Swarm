import type { RunStatus } from '@elswarm/shared';
import mongoose, { Types, type UpdateQuery } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { RunModel, UsageModel, type RunDoc, type StoredRunEvent } from './run.models.ts';

/** A run belongs to the person who asked. Nobody else in the organisation reads it. */
export type RunScope = { organizationId: string; eventId: string; by: string };

type NewRun = RunScope &
  Pick<RunDoc, 'channel' | 'audience' | 'text' | 'promptVersion' | 'model'> & {
    conversationId: string | null;
  };

export async function insert({ conversationId, ...values }: NewRun): Promise<RunDoc> {
  const created = await RunModel.create({
    ...values,
    conversationId: conversationId ?? new Types.ObjectId(),
    touchedAt: new Date(),
  });
  return created.toObject();
}

export async function find(scope: RunScope, runId: string): Promise<RunDoc | null> {
  return RunModel.findOne({ ...scope, _id: runId }).lean<RunDoc>();
}

/** Newest first. */
export async function list(
  scope: RunScope,
  conversationId: string | undefined,
  page: Page,
): Promise<RunDoc[]> {
  return RunModel.find({
    ...scope,
    ...(conversationId && { conversationId }),
    ...startingAfter<RunDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<RunDoc[]>();
}

type Key = Pick<RunDoc, '_id' | 'organizationId'>;
/** An event is one of several shapes, which the types of Mongoose cannot follow. */
const pushed = (events: StoredRunEvent): UpdateQuery<RunDoc> => ({ $push: { events } });
const running = ({ _id, organizationId }: Key) => ({
  _id,
  organizationId,
  status: 'running' as const,
});

/** False when the run is over, for example because somebody cancelled it. */
export async function addEvent(run: Key, event: StoredRunEvent): Promise<boolean> {
  const { matchedCount } = await RunModel.updateOne(running(run), {
    ...pushed(event),
    $set: { touchedAt: event.at },
  });
  return matchedCount > 0;
}

/** True for the one who ended it. */
export async function finish(
  run: Key,
  status: Exclude<RunStatus, 'running'>,
  answer: string | null,
  event: StoredRunEvent,
): Promise<boolean> {
  const { matchedCount } = await RunModel.updateOne(running(run), {
    ...pushed(event),
    $set: { status, answer, touchedAt: event.at },
  });
  return matchedCount > 0;
}

/** After an interruption: only what was heard counts as said. */
export async function setHeard(run: Key, answer: string): Promise<void> {
  await RunModel.updateOne(
    { _id: run._id, organizationId: run.organizationId },
    { $set: { answer } },
  );
}

export async function setFirst(run: Key, firstMs: number): Promise<void> {
  await RunModel.updateOne(
    { _id: run._id, organizationId: run.organizationId, firstMs: null },
    { $set: { firstMs } },
  );
}

/** Runs whose process died in the middle. */
export async function listSilent(organizationId: string, since: Date): Promise<RunDoc[]> {
  const touchedAt = mongoose.trusted({ $lt: since });
  return RunModel.find({ organizationId, status: 'running', touchedAt })
    .limit(100)
    .lean<RunDoc[]>();
}

// Tokens ------------------------------------------------------------------------------------------

const today = () => new Date().toISOString().slice(0, 10);

export async function addUsage(
  organizationId: string,
  audience: RunDoc['audience'],
  model: string,
  { input, output }: { input: number; output: number },
): Promise<void> {
  await UsageModel.updateOne(
    { organizationId, day: today(), audience, model },
    { $inc: { input, output, calls: 1 } },
    { upsert: true },
  );
}

export async function tokensToday(
  organizationId: string,
  audience: RunDoc['audience'],
): Promise<number> {
  const rows = await UsageModel.find({ organizationId, day: today(), audience });
  return rows.reduce((sum, { input, output }) => sum + input + output, 0);
}
