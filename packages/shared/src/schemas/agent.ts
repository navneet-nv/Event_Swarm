import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { IdSchema, PageQuerySchema } from './event.ts';

/** What is connected on this server. Nothing pretends to work without its key. */
export const AiStatusSchema = z.strictObject({
  assistant: z.boolean(),
  /** Speaking and listening on the server. Without it, the browser can do both by itself. */
  voice: z.boolean(),
});
export type AiStatus = z.infer<typeof AiStatusSchema>;

export const StartRunSchema = z.strictObject({
  text: z.string().trim().min(1, 'Say what you need').max(2000),
  /** To go on with an earlier conversation. */
  conversationId: IdSchema.nullable().default(null),
});
export type StartRun = z.infer<typeof StartRunSchema>;

export const RUN_STATUSES = ['running', 'done', 'failed', 'cancelled'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

const base = { n: z.number().int().min(1), at: z.iso.datetime() };
/**
 * What happened in a run, with a number that counts up. A client that was away asks for everything
 * after the last number that it saw.
 */
export const RunEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('started') }),
  /** A tool begins or ends. `label` is for people, such as "Looks for free rooms". */
  z.strictObject({ ...base, type: z.literal('tool.started'), tool: z.string(), label: z.string() }),
  z.strictObject({
    ...base,
    type: z.literal('tool.finished'),
    tool: z.string(),
    /** null when it worked. */
    problem: z.string().nullable(),
  }),
  z.strictObject({ ...base, type: z.literal('proposal.created'), proposalId: z.string() }),
  /** The titles of the articles that an answer comes from. */
  z.strictObject({ ...base, type: z.literal('sources'), titles: z.array(z.string()) }),
  z.strictObject({ ...base, type: z.literal('answer'), text: z.string() }),
  z.strictObject({
    ...base,
    type: z.literal('finished'),
    status: z.enum(RUN_STATUSES),
    problem: z.string().nullable(),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
/** Pieces of the answer while it is written. They are not kept: "answer" has all of it. */
export const RunDeltaSchema = z.strictObject({ type: z.literal('delta'), text: z.string() });
export type RunDelta = z.infer<typeof RunDeltaSchema>;
export const RunStreamSchema = z.union([RunEventSchema, RunDeltaSchema]);

export const RunSchema = z.strictObject({
  id: z.string(),
  conversationId: z.string(),
  channel: z.enum(['text', 'voice']),
  text: z.string(),
  status: z.enum(RUN_STATUSES),
  events: z.array(RunEventSchema),
  /** Milliseconds from the question to the first word or sound of the answer. */
  firstMs: z.number().int().min(0).nullable(),
  createdAt: z.iso.datetime(),
});
export type Run = z.infer<typeof RunSchema>;
export const RunPageSchema = PaginatedSchema(RunSchema);
export const RunQuerySchema = PageQuerySchema.extend({ conversationId: IdSchema.optional() });
export type RunQuery = z.infer<typeof RunQuerySchema>;
export const StreamQuerySchema = z.strictObject({
  /** The last number that was seen. */
  after: z.coerce.number().int().min(0).max(100_000).default(0),
});
