import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { PageQuerySchema } from './event.ts';

export const MAX_ARTICLES = 200;
/** What visitors ask deletes itself after this. */
export const VISITOR_RUN_DAYS = 30;

/** Something that the helpline may tell visitors, in the words of the organisers. */
export const CreateArticleSchema = z.strictObject({
  /** A question, or what it is about. */
  title: z.string().trim().min(1, 'Give it a title').max(200),
  text: z.string().trim().min(1, 'Write the answer').max(10_000),
});
export type CreateArticle = z.infer<typeof CreateArticleSchema>;
export const UpdateArticleSchema = CreateArticleSchema.extend({
  version: z.number().int().min(1),
});
export type UpdateArticle = z.infer<typeof UpdateArticleSchema>;
export const ArticleSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  version: z.number().int(),
});
export type Article = z.infer<typeof ArticleSchema>;
export const ArticleListSchema = z.strictObject({ data: z.array(ArticleSchema) });

/** How the helpline presents itself. Everything else about it is fixed by us. */
export const SaveHelplineSchema = z.strictObject({
  isOn: z.boolean(),
  /** What visitors call it. */
  name: z.string().trim().min(1, 'Give it a name').max(40),
  greeting: z.string().trim().min(1, 'Say hello').max(300),
  /** How it should sound, such as "short and cheerful". It cannot change what it may do. */
  style: z.string().trim().max(300),
  hasVoice: z.boolean(),
});
export type SaveHelpline = z.infer<typeof SaveHelplineSchema>;
export const HelplineSchema = SaveHelplineSchema;
export type Helpline = z.infer<typeof HelplineSchema>;

/** What a visitor asked and the helpline could not answer. */
export const OpenQuestionSchema = z.strictObject({
  id: z.string(),
  text: z.string(),
  /** How often something very similar was asked. */
  count: z.number().int(),
  at: z.iso.datetime(),
});
export type OpenQuestion = z.infer<typeof OpenQuestionSchema>;
export const OpenQuestionPageSchema = PaginatedSchema(OpenQuestionSchema);
export const OpenQuestionQuerySchema = PageQuerySchema;

/** For visitors: what there is, without how it is set up. */
export const PublicHelplineSchema = z.strictObject({
  name: z.string(),
  greeting: z.string(),
  hasVoice: z.boolean(),
});
export type PublicHelpline = z.infer<typeof PublicHelplineSchema>;

/** A pass for one visit, so that somebody without an account can read their own answers. */
export const VisitSchema = z.strictObject({ visit: z.string(), expiresAt: z.iso.datetime() });
export type Visit = z.infer<typeof VisitSchema>;

/** For organisers with a phone number of their own: where their phone service asks what to do. */
export const HelplinePhoneSchema = z.strictObject({
  /** null when this server has no voice. */
  address: z.string().nullable(),
});
export type HelplinePhone = z.infer<typeof HelplinePhoneSchema>;

// Looking at the talks ----------------------------------------------------------------------------

/** One conversation of a visitor with the helpline. We do not know whose it was. */
export const TalkSchema = z.strictObject({
  id: z.string(),
  channel: z.enum(['text', 'voice']),
  firstQuestion: z.string(),
  questions: z.number().int(),
  /** Questions that were passed on to the organisers. */
  unanswered: z.number().int(),
  startedAt: z.iso.datetime(),
});
export type Talk = z.infer<typeof TalkSchema>;
export const TalkPageSchema = PaginatedSchema(TalkSchema);

/** The last 30 days, which is as long as talks are kept. */
export const TalkNumbersSchema = z.strictObject({
  talks: z.number().int(),
  questions: z.number().int(),
  spoken: z.number().int(),
  unanswered: z.number().int(),
  failed: z.number().int(),
  /** Half of the answers began faster than this, in milliseconds. null without any. */
  typicalFirstMs: z.number().int().nullable(),
  /** Nineteen out of twenty began faster than this. */
  slowFirstMs: z.number().int().nullable(),
});
export type TalkNumbers = z.infer<typeof TalkNumbersSchema>;
