import { z } from 'zod';

/** Audio in both directions: 16-bit PCM, little-endian, mono, as Base64 in JSON. */
export const VOICE_SAMPLE_RATE = 24_000;

export const StartVoiceSchema = z.strictObject({
  conversationId: z
    .string()
    .regex(/^[0-9a-f]{24}$/)
    .nullable()
    .default(null),
  /** What the person speaks. "multi" when they mix Hindi and English. */
  language: z.enum(['en', 'hi', 'multi']).default('multi'),
});
export type StartVoice = z.infer<typeof StartVoiceSchema>;
export type VoiceLanguage = StartVoice['language'];

export const VoiceTicketSchema = z.strictObject({
  /** Behind the address of the API, for a WebSocket. Good for one minute. */
  path: z.string(),
  sampleRate: z.number().int(),
});
export type VoiceTicket = z.infer<typeof VoiceTicketSchema>;

/** From the browser. */
export const VoiceInSchema = z.discriminatedUnion('type', [
  /** 200 kB are more than two seconds, and the browser sends every 50 ms. */
  z.strictObject({ type: z.literal('audio'), data: z.base64().max(200_000) }),
  /** Typed words, for somebody who cannot speak at this moment. */
  z.strictObject({ type: z.literal('text'), text: z.string().trim().min(1).max(2000) }),
  /** A button instead of speaking over it. */
  z.strictObject({ type: z.literal('interrupt') }),
  /** How much of an answer the loudspeaker has played, in milliseconds. */
  z.strictObject({ type: z.literal('played'), turn: z.number().int(), ms: z.number().min(0) }),
  z.strictObject({ type: z.literal('end') }),
]);
export type VoiceIn = z.infer<typeof VoiceInSchema>;

export const VOICE_STATES = ['listening', 'thinking', 'speaking'] as const;
export const VOICE_ENDS = ['user', 'agent', 'silence', 'time', 'error', 'stopped'] as const;

/** From the API. `turn` counts the answers, so that late audio of an old one can be ignored. */
export const VoiceOutSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready'), conversationId: z.string().nullable() }),
  z.strictObject({ type: z.literal('state'), state: z.enum(VOICE_STATES) }),
  /** What was understood so far. It can still change until `isFinal`. */
  z.strictObject({ type: z.literal('heard'), text: z.string(), isFinal: z.boolean() }),
  z.strictObject({ type: z.literal('run'), turn: z.number().int(), runId: z.string() }),
  z.strictObject({ type: z.literal('said'), turn: z.number().int(), text: z.string() }),
  z.strictObject({ type: z.literal('tool'), turn: z.number().int(), label: z.string() }),
  z.strictObject({ type: z.literal('proposal'), turn: z.number().int(), proposalId: z.string() }),
  z.strictObject({ type: z.literal('audio'), turn: z.number().int(), data: z.string() }),
  /** Throw away what was not played yet: the person speaks. */
  z.strictObject({ type: z.literal('clear'), turn: z.number().int() }),
  /** Milliseconds from the end of the question to each step of the answer. */
  z.strictObject({
    type: z.literal('latency'),
    turn: z.number().int(),
    heard: z.number(),
    firstWord: z.number(),
    firstSound: z.number(),
  }),
  /** Only when a call is practised: what would be written down for the organisers. */
  z.strictObject({ type: z.literal('result'), result: z.string(), note: z.string().nullable() }),
  z.strictObject({ type: z.literal('problem'), text: z.string() }),
  z.strictObject({ type: z.literal('end'), reason: z.enum(VOICE_ENDS) }),
]);
export type VoiceOut = z.infer<typeof VoiceOutSchema>;
export type VoiceEnd = (typeof VOICE_ENDS)[number];
