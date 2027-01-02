import { z } from 'zod';
import { IdSchema } from './event.ts';

// Problems that somebody reports ------------------------------------------------------------------

export const CreateIssueSchema = z.strictObject({
  title: z.string().trim().min(1, 'Say what is wrong').max(200),
  /** Where it is, in the words of whoever saw it. */
  place: z.string().trim().max(100).default(''),
  isUrgent: z.boolean().default(false),
});
export type CreateIssue = z.infer<typeof CreateIssueSchema>;
export const UpdateIssueSchema = z.strictObject({ isDone: z.boolean() });
export const IssueSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  place: z.string(),
  isUrgent: z.boolean(),
  by: z.string(),
  at: z.iso.datetime(),
  doneBy: z.string().nullable(),
  doneAt: z.iso.datetime().nullable(),
});
export type Issue = z.infer<typeof IssueSchema>;
/** Open ones first, and the done ones of today. */
export const IssueListSchema = z.strictObject({ data: z.array(IssueSchema) });

// What the watch officer notices ------------------------------------------------------------------

export const URGENCIES = ['now', 'soon', 'note'] as const;
export const PAGES = [
  '',
  'proposals',
  'messages',
  'calls',
  'check-in',
  'helpline',
  'live',
] as const;

/** Found by rules in code and not by a model, so the same day always gives the same list. */
export const ProblemSchema = z.strictObject({
  /** The same problem has the same key, so somebody who has seen it is not told again. */
  key: z.string().max(200),
  urgency: z.enum(URGENCIES),
  text: z.string(),
  /** What somebody could say to the assistant about it. */
  ask: z.string().nullable(),
  /** Where it can be dealt with by hand. */
  page: z.enum(PAGES),
  seenBy: z.string().nullable(),
});
export type Problem = z.infer<typeof ProblemSchema>;
export const SeenProblemSchema = z.strictObject({ key: z.string().min(1).max(200) });

export const LiveSessionSchema = z.strictObject({
  id: IdSchema,
  title: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  room: z.string().nullable(),
  people: z.array(z.string()),
});
export type LiveSession = z.infer<typeof LiveSessionSchema>;

export const LiveSchema = z.strictObject({
  /** The clock of the server. The one of a screen in a hall is often wrong. */
  at: z.iso.datetime(),
  now: z.array(LiveSessionSchema),
  next: z.array(LiveSessionSchema),
  problems: z.array(ProblemSchema),
});
export type Live = z.infer<typeof LiveSchema>;
