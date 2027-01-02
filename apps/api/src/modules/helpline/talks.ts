import { RunSchema, type PageQuery, type Talk, type TalkNumbers } from '@elswarm/shared';
import mongoose, { type PipelineStage, type Types } from 'mongoose';
import { z } from 'zod';
import { notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { findEvent } from '../events/event.repo.ts';
import { RunModel, type RunDoc } from '../runs/run.models.ts';
import { toRun } from '../runs/run.routes.ts';

// What visitors asked, for the people who run the event. Visitors are told that organisers can read it.

const id = (text: string) => new mongoose.Types.ObjectId(text);
const MAX_TURNS = 200;
export const TalkDetailSchema = z.strictObject({ data: z.array(RunSchema) });

/** The tool that passes a question on. Whoever used it had no answer. */
const WAS_PASSED_ON = {
  $in: ['ask_a_person', { $ifNull: ['$events.tool', []] }],
};

async function scopeOf(org: OrgContext, eventId: string) {
  if (!(await findEvent(org.id, eventId))) throw notFound();
  return { organizationId: id(org.id), eventId: id(eventId), audience: 'visitor' as const };
}

type Row = {
  _id: Types.ObjectId;
  channel: Talk['channel'];
  firstQuestion: string;
  questions: number;
  unanswered: number;
  startedAt: Date;
};

/** Newest first. */
export async function listTalks(org: OrgContext, eventId: string, query: PageQuery) {
  const scope = await scopeOf(org, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (row: Row) => row.startedAt,
    ({ limit, after }) => {
      const older: PipelineStage[] = after
        ? [
            {
              $match: {
                $or: [
                  { startedAt: { $lt: after.at } },
                  { startedAt: after.at, _id: { $lt: id(after.id) } },
                ],
              },
            },
          ]
        : [];
      return RunModel.aggregate<Row>([
        { $match: scope },
        { $sort: { createdAt: 1, _id: 1 } },
        {
          $group: {
            _id: '$conversationId',
            channel: { $first: '$channel' },
            firstQuestion: { $first: '$text' },
            questions: { $sum: 1 },
            unanswered: { $sum: { $cond: [WAS_PASSED_ON, 1, 0] } },
            startedAt: { $first: '$createdAt' },
          },
        },
        ...older,
        { $sort: { startedAt: -1, _id: -1 } },
        { $limit: limit },
      ]);
    },
  );
  const data = docs.map(({ _id, startedAt, ...rest }): Talk => ({
    id: _id.toString(),
    ...rest,
    startedAt: startedAt.toISOString(),
  }));
  return { data, nextCursor };
}

/** Everything that was said, with the steps and sources in between. */
export async function readTalk(org: OrgContext, eventId: string, conversationId: string) {
  const scope = await scopeOf(org, eventId);
  const docs = await RunModel.find({ ...scope, conversationId })
    .sort({ createdAt: 1, _id: 1 })
    .limit(MAX_TURNS)
    .lean<RunDoc[]>();
  if (docs.length === 0) throw notFound();
  return { data: docs.map(toRun) };
}

export async function readTalkNumbers(org: OrgContext, eventId: string): Promise<TalkNumbers> {
  const scope = await scopeOf(org, eventId);
  const [found] = await RunModel.aggregate<
    Omit<TalkNumbers, 'talks' | 'typicalFirstMs' | 'slowFirstMs'> & {
      talks: number;
      times: number[];
    }
  >([
    { $match: scope },
    {
      $group: {
        _id: null,
        conversations: { $addToSet: '$conversationId' },
        questions: { $sum: 1 },
        spoken: { $sum: { $cond: [{ $eq: ['$channel', 'voice'] }, 1, 0] } },
        unanswered: { $sum: { $cond: [WAS_PASSED_ON, 1, 0] } },
        failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
        times: { $push: '$firstMs' },
      },
    },
    {
      $project: {
        _id: 0,
        talks: { $size: '$conversations' },
        questions: 1,
        spoken: 1,
        unanswered: 1,
        failed: 1,
        times: { $filter: { input: '$times', cond: { $isNumber: '$$this' } } },
      },
    },
  ]);
  if (!found) {
    const none = { talks: 0, questions: 0, spoken: 0, unanswered: 0, failed: 0 };
    return { ...none, typicalFirstMs: null, slowFirstMs: null };
  }
  const { times, ...rest } = found;
  const sorted = times.toSorted((a, b) => a - b);
  const at = (share: number) => {
    const value = sorted[Math.ceil(sorted.length * share) - 1];
    return value === undefined ? null : Math.round(value);
  };
  return { ...rest, typicalFirstMs: at(0.5), slowFirstMs: at(0.95) };
}
