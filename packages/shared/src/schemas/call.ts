import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { IdSchema, PageQuerySchema } from './event.ts';
import { StartVoiceSchema, type VoiceLanguage } from './voice.ts';

/** People in one proposal. A call disturbs more than an email, so this is a small number. */
export const MAX_CALLS = 30;
/** Nobody is called earlier or later than this, by the clock at the event. */
export const CALL_HOURS = { from: 9, until: 21 } as const;
export const MAX_CALL_MINUTES = 5;

/**
 * A number that can be called from anywhere, or null. People type numbers in every way. One without a
 * country code could belong to two people in the world, so it is not guessed.
 */
export function callableNumber(phone: string | null): string | null {
  const number = (phone ?? '').replaceAll(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}
/** Enough to recognise it, and not enough to call it. */
export const maskNumber = (number: string): string => `${number.slice(0, 3)} … ${number.slice(-4)}`;

const spoken = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^{}<>]*$/, 'Write only what should be said. The name is added by itself');
export const StartCallsSchema = z.strictObject({
  kind: z.literal('phone.start_calls'),
  /** Said word for word after the greeting. */
  say: spoken(600).min(1, 'Write what should be said'),
  /** What they should answer. Empty when they only have to know something. */
  question: spoken(200).default(''),
  language: StartVoiceSchema.shape.language,
  /** Exactly these people. */
  personIds: z
    .array(IdSchema)
    .min(1, 'Nobody would be called')
    .max(MAX_CALLS)
    .refine((list) => new Set(list).size === list.length, 'Each person is called once'),
});
export type StartCalls = z.infer<typeof StartCallsSchema>;

type Opening = { name: string; organization: string; event: string } & Pick<
  StartCalls,
  'say' | 'question'
>;
/** How every call begins. Who calls, and that it is not a person, is not left to a model. */
export function openingOf(
  { name, organization, event, say, question }: Opening,
  language: VoiceLanguage,
): string {
  const greeting =
    language === 'hi'
      ? `नमस्ते ${name}! यह ${organization} की ओर से एक AI असिस्टेंट की कॉल है, ${event} के बारे में।`
      : `Hello ${name}! This is an AI assistant, calling for ${organization} about ${event}.`;
  return [greeting, say, question].filter(Boolean).join(' ');
}

const count = z.number().int().min(0);
export const StartCallsPreviewSchema = z.strictObject({
  kind: z.literal('phone.start_calls'),
  language: StartVoiceSchema.shape.language,
  /** Who is called, with a number that is only good for recognising it. */
  people: z.array(z.strictObject({ name: z.string(), number: z.string() })),
  /** Who cannot be called, because there is no number with a country code. */
  withoutNumber: z.array(z.string()),
  /** Asked not to be called again. */
  refused: count,
  question: z.string(),
  /** The first words for the first person. */
  opening: z.string(),
});

export const CALL_STATUSES = [
  'waiting',
  /** The service is being asked at this moment. After a crash nobody knows how that ended. */
  'dialing',
  'ringing',
  'talking',
  'done',
  'no_answer',
  'failed',
  /** It may have rung or not. Nobody is called a second time by itself. */
  'unknown',
  'cancelled',
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** How a talk ended, as the agent wrote it down. */
export const CALL_RESULTS = [
  /** Agreed. When nothing was asked: understood. */
  'yes',
  'no',
  'other',
  'later',
  'wrong_person',
  'voicemail',
  'no_more_calls',
] as const;
export type CallResult = (typeof CALL_RESULTS)[number];

export const CallListSchema = z.strictObject({
  id: z.string(),
  say: z.string(),
  question: z.string(),
  status: z.enum(['calling', 'finished', 'stopped']),
  counts: z.record(z.enum(CALL_STATUSES), count),
  results: z.record(z.enum(CALL_RESULTS), count),
  createdAt: z.iso.datetime(),
});
export type CallList = z.infer<typeof CallListSchema>;
export const CallListPageSchema = PaginatedSchema(CallListSchema);

export const CallSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  status: z.enum(CALL_STATUSES),
  result: z.enum(CALL_RESULTS).nullable(),
  /** What the agent wrote down for the organisers. */
  note: z.string().nullable(),
  seconds: z.number().int().min(0).nullable(),
  problem: z.string().nullable(),
});
export type Call = z.infer<typeof CallSchema>;
export const CallPageSchema = PaginatedSchema(CallSchema);
export const CallQuerySchema = PageQuerySchema;

/** What was said on the phone. It is deleted after 30 days, and the result stays. */
export const CallTalkSchema = z.strictObject({
  lines: z.array(z.strictObject({ by: z.enum(['agent', 'person']), text: z.string() })),
});
export type CallTalk = z.infer<typeof CallTalkSchema>;
