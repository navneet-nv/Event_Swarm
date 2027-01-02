import type { Helpline } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const event = { type: Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true };
type OfEvent = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
};

/** How the helpline of an event presents itself. Without one of these, it is off. */
export type HelplineDoc = OfEvent & Helpline;
const helplineSchema = new Schema<HelplineDoc>({
  eventId: event,
  isOn: { type: Boolean, required: true },
  name: { type: String, required: true },
  greeting: { type: String, required: true },
  style: { type: String, default: '' },
  hasVoice: { type: Boolean, required: true },
});
helplineSchema.plugin(tenantGuard);
helplineSchema.index({ organizationId: 1, eventId: 1 }, { unique: true });
export const HelplineModel = model<HelplineDoc>('Helpline', helplineSchema, 'helplines');

export type ArticleDoc = OfEvent & { title: string; text: string; version: number };
const articleSchema = new Schema<ArticleDoc>(
  {
    eventId: event,
    title: { type: String, required: true },
    text: { type: String, required: true },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
articleSchema.plugin(tenantGuard);
articleSchema.index({ organizationId: 1, eventId: 1, _id: 1 });
export const ArticleModel = model<ArticleDoc>('Article', articleSchema, 'articles');

/** What is searched: an article in pieces, each with its meaning in numbers. */
export type ArticlePartDoc = OfEvent & {
  articleId: Types.ObjectId;
  title: string;
  text: string;
  /** null until a job has asked the model for it. Until then it is found by its words alone. */
  vector: number[] | null;
};
const partSchema = new Schema<ArticlePartDoc>({
  eventId: event,
  articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true, immutable: true },
  title: { type: String, required: true },
  text: { type: String, required: true },
  vector: { type: [Number], default: null },
});
partSchema.plugin(tenantGuard);
partSchema.index({ organizationId: 1, eventId: 1, articleId: 1 });
export const ArticlePartModel = model<ArticlePartDoc>('ArticlePart', partSchema, 'article_parts');

export type OpenQuestionDoc = OfEvent & {
  text: string;
  /** Its words without order, so that the same question counts up instead of filling the list. */
  key: string;
  count: number;
  at: Date;
};
const questionSchema = new Schema<OpenQuestionDoc>({
  eventId: event,
  text: { type: String, required: true },
  key: { type: String, required: true },
  count: { type: Number, default: 1 },
  at: { type: Date, required: true },
});
questionSchema.plugin(tenantGuard);
questionSchema.index({ organizationId: 1, eventId: 1, key: 1 }, { unique: true });
questionSchema.index({ organizationId: 1, eventId: 1, at: -1, _id: -1 });
export const OpenQuestionModel = model<OpenQuestionDoc>(
  'OpenQuestion',
  questionSchema,
  'open_questions',
);
