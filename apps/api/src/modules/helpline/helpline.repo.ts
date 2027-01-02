import type { CreateArticle, SaveHelpline } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import {
  ArticleModel,
  ArticlePartModel,
  HelplineModel,
  OpenQuestionModel,
  type ArticleDoc,
  type ArticlePartDoc,
  type HelplineDoc,
  type OpenQuestionDoc,
} from './helpline.models.ts';
import { toParts } from './search.ts';

export type Scope = { organizationId: string; eventId: string };

export async function findHelpline(scope: Scope): Promise<HelplineDoc | null> {
  return HelplineModel.findOne(scope).lean<HelplineDoc>();
}

export async function saveHelpline(
  scope: Scope,
  values: SaveHelpline,
  session: ClientSession,
): Promise<void> {
  await HelplineModel.updateOne(scope, { $set: values }, { upsert: true, session });
}

// Articles ----------------------------------------------------------------------------------------

export async function listArticles(scope: Scope): Promise<ArticleDoc[]> {
  return ArticleModel.find(scope).sort({ _id: 1 }).lean<ArticleDoc[]>();
}

export async function countArticles(scope: Scope, session: ClientSession): Promise<number> {
  return ArticleModel.countDocuments(scope).session(session);
}

/** An article and its pieces always change together, so nobody finds something that is gone. */
async function writeParts(scope: Scope, article: ArticleDoc, session: ClientSession) {
  const { _id, title, text } = article;
  await ArticlePartModel.deleteMany({ ...scope, articleId: _id }, { session });
  const parts = toParts({ id: _id.toString(), title, text });
  await ArticlePartModel.insertMany(
    parts.map((part) => ({ ...scope, ...part })),
    { session },
  );
}

export async function insertArticle(
  scope: Scope,
  input: CreateArticle,
  session: ClientSession,
): Promise<ArticleDoc> {
  const [created] = await ArticleModel.create([{ ...scope, ...input }], { session });
  if (!created) throw new Error('MongoDB returned no article');
  const article = created.toObject();
  await writeParts(scope, article, session);
  return article;
}

/** Returns null when the article is not at this version any more. */
export async function updateArticle(
  scope: Scope,
  articleId: string,
  { version, ...input }: CreateArticle & { version: number },
  session: ClientSession,
): Promise<ArticleDoc | null> {
  const updated = await ArticleModel.findOneAndUpdate(
    { ...scope, _id: articleId, version },
    { $set: input, $inc: { version: 1 } },
    { session, returnDocument: 'after' },
  ).lean<ArticleDoc>();
  if (updated) await writeParts(scope, updated, session);
  return updated;
}

export async function articleExists(scope: Scope, articleId: string, session: ClientSession) {
  return (await ArticleModel.exists({ ...scope, _id: articleId }).session(session)) !== null;
}

export async function removeArticle(
  scope: Scope,
  articleId: string,
  session: ClientSession,
): Promise<boolean> {
  await ArticlePartModel.deleteMany({ ...scope, articleId }, { session });
  const { deletedCount } = await ArticleModel.deleteOne({ ...scope, _id: articleId }, { session });
  return deletedCount > 0;
}

export async function listParts(scope: Scope): Promise<ArticlePartDoc[]> {
  return ArticlePartModel.find(scope).sort({ _id: 1 }).lean<ArticlePartDoc[]>();
}

export async function partsWithoutVector(scope: Scope, limit: number): Promise<ArticlePartDoc[]> {
  return ArticlePartModel.find({ ...scope, vector: null })
    .limit(limit)
    .lean<ArticlePartDoc[]>();
}

export async function setVector(part: ArticlePartDoc, vector: number[]): Promise<void> {
  const { organizationId, _id } = part;
  await ArticlePartModel.updateOne({ organizationId, _id }, { $set: { vector } });
}

// Open questions ----------------------------------------------------------------------------------

export async function addQuestion(scope: Scope, text: string, key: string): Promise<void> {
  await OpenQuestionModel.updateOne(
    { ...scope, key },
    { $set: { at: new Date() }, $setOnInsert: { text }, $inc: { count: 1 } },
    { upsert: true, setDefaultsOnInsert: false },
  );
}

export async function countQuestions(scope: Scope): Promise<number> {
  return OpenQuestionModel.countDocuments(scope);
}

/** The latest first. */
export async function listQuestions(scope: Scope, page: Page): Promise<OpenQuestionDoc[]> {
  return OpenQuestionModel.find({
    ...scope,
    ...startingAfter<OpenQuestionDoc>('at', page.after, 'down'),
  })
    .sort({ at: -1, _id: -1 })
    .limit(page.limit)
    .lean<OpenQuestionDoc[]>();
}

export async function removeQuestion(
  scope: Scope,
  questionId: string,
  session: ClientSession,
): Promise<boolean> {
  const { deletedCount } = await OpenQuestionModel.deleteOne(
    { ...scope, _id: questionId },
    { session },
  );
  return deletedCount > 0;
}

/** For an event that is deleted as a whole. */
export async function removeAll(scope: Scope, session: ClientSession): Promise<void> {
  await HelplineModel.deleteMany(scope, { session });
  await ArticleModel.deleteMany(scope, { session });
  await ArticlePartModel.deleteMany(scope, { session });
  await OpenQuestionModel.deleteMany(scope, { session });
}
