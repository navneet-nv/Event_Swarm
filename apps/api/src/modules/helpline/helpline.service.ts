import type {
  Article,
  CreateArticle,
  Helpline,
  OpenQuestion,
  PageQuery,
  PublicHelpline,
  SaveHelpline,
  UpdateArticle,
} from '@elswarm/shared';
import { MAX_ARTICLES } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import type { Embedder } from '../../agents/embedder.ts';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import type { ArticleDoc, OpenQuestionDoc } from './helpline.models.ts';
import * as repo from './helpline.repo.ts';
import type { Scope } from './helpline.repo.ts';
import { findByMeaning, findByWords, fuse, wordsOf, type Found } from './search.ts';

const DEFAULT: Helpline = {
  isOn: false,
  name: 'Helpline',
  greeting: 'Hello! Ask me anything about this event.',
  style: '',
  hasVoice: true,
};
/** More than this is somebody who plays with it. The list should stay one that people read. */
const MAX_OPEN = 500;
const EMBED_AT_ONCE = 50;

const scopeOf = (org: Pick<OrgContext, 'id'>, eventId: string): Scope => ({
  organizationId: org.id,
  eventId,
});
const toArticle = ({ _id, title, text, version }: ArticleDoc): Article => ({
  id: _id.toString(),
  title,
  text,
  version,
});

async function requireEvent(org: OrgContext, eventId: string): Promise<Scope> {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
  return scopeOf(org, eventId);
}

const askForVectors = (jobs: JobSender, { organizationId, eventId }: Scope) =>
  jobs.addOrLater('articles.embed', { organizationId, eventId, at: Date.now() });

export async function getHelpline(org: OrgContext, eventId: string): Promise<Helpline> {
  const found = await repo.findHelpline(await requireEvent(org, eventId));
  if (!found) return DEFAULT;
  const { isOn, name, greeting, style, hasVoice } = found;
  return { isOn, name, greeting, style, hasVoice };
}

export async function saveHelpline(
  org: OrgContext,
  eventId: string,
  input: SaveHelpline,
): Promise<Helpline> {
  const scope = await requireEvent(org, eventId);
  await inTransaction(async (session) => {
    await repo.saveHelpline(scope, input, session);
    await audit.record(org, 'helpline.saved', eventId, session, { isOn: input.isOn });
  });
  return input;
}

/** For visitors. null when it is off. */
export async function findPublicHelpline(
  scope: Scope,
  hasVoice: boolean,
): Promise<PublicHelpline | null> {
  const found = await repo.findHelpline(scope);
  if (!found?.isOn) return null;
  return { name: found.name, greeting: found.greeting, hasVoice: found.hasVoice && hasVoice };
}

// Articles ----------------------------------------------------------------------------------------

export async function listArticles(org: OrgContext, eventId: string): Promise<Article[]> {
  return (await repo.listArticles(await requireEvent(org, eventId))).map(toArticle);
}

async function addArticle(
  org: OrgContext,
  scope: Scope,
  input: CreateArticle,
  session: ClientSession,
): Promise<ArticleDoc> {
  if ((await repo.countArticles(scope, session)) >= MAX_ARTICLES) {
    throw conflict('too-many-articles', `An event can have ${MAX_ARTICLES} articles.`);
  }
  const created = await repo.insertArticle(scope, input, session);
  await audit.record(org, 'article.created', created._id, session);
  return created;
}

export async function createArticle(
  org: OrgContext,
  eventId: string,
  input: CreateArticle,
  jobs: JobSender,
): Promise<Article> {
  const scope = await requireEvent(org, eventId);
  const created = await inTransaction((session) => addArticle(org, scope, input, session));
  await askForVectors(jobs, scope);
  return toArticle(created);
}

export async function updateArticle(
  org: OrgContext,
  eventId: string,
  articleId: string,
  input: UpdateArticle,
  jobs: JobSender,
): Promise<Article> {
  const scope = scopeOf(org, eventId);
  const updated = await inTransaction(async (session) => {
    const article = await repo.updateArticle(scope, articleId, input, session);
    if (!article) {
      if (await repo.articleExists(scope, articleId, session)) throw changedByOthers();
      throw notFound();
    }
    await audit.record(org, 'article.updated', articleId, session);
    return article;
  });
  await askForVectors(jobs, scope);
  return toArticle(updated);
}

export async function deleteArticle(
  org: OrgContext,
  eventId: string,
  articleId: string,
): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await repo.removeArticle(scopeOf(org, eventId), articleId, session))) throw notFound();
    await audit.record(org, 'article.deleted', articleId, session);
  });
}

// Questions without an answer ---------------------------------------------------------------------

export async function listQuestions(org: OrgContext, eventId: string, query: PageQuery) {
  const scope = await requireEvent(org, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (doc: OpenQuestionDoc) => doc.at,
    (page) => repo.listQuestions(scope, page),
  );
  const data = docs.map(({ _id, text, count, at }): OpenQuestion => ({
    id: _id.toString(),
    text,
    count,
    at: at.toISOString(),
  }));
  return { data, nextCursor };
}

/** The answer of a person becomes an article, so that the next visitor gets it at once. */
export async function answerQuestion(
  org: OrgContext,
  eventId: string,
  questionId: string,
  input: CreateArticle,
  jobs: JobSender,
): Promise<Article> {
  const scope = scopeOf(org, eventId);
  const created = await inTransaction(async (session) => {
    if (!(await repo.removeQuestion(scope, questionId, session))) throw notFound();
    return addArticle(org, scope, input, session);
  });
  await askForVectors(jobs, scope);
  return toArticle(created);
}

export async function dismissQuestion(
  org: OrgContext,
  eventId: string,
  questionId: string,
): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await repo.removeQuestion(scopeOf(org, eventId), questionId, session))) throw notFound();
    await audit.record(org, 'question.dismissed', questionId, session);
  });
}

export async function addOpenQuestion(scope: Scope, text: string): Promise<void> {
  const key = [...new Set(wordsOf(text))].toSorted().join(' ').slice(0, 300) || text.toLowerCase();
  if ((await repo.countQuestions(scope)) >= MAX_OPEN) return;
  await repo.addQuestion(scope, text, key);
}

// Search ------------------------------------------------------------------------------------------

/** Gives every piece of the articles its meaning in numbers. Safe to do again at any time. */
export function createEmbedJob(embed: Embedder | null) {
  return async (scope: Scope): Promise<void> => {
    if (!embed) return;
    for (;;) {
      const parts = await repo.partsWithoutVector(scope, EMBED_AT_ONCE);
      if (parts.length === 0) return;
      const vectors = await embed(parts.map(({ title, text }) => `${title}\n${text}`));
      for (const [at, part] of parts.entries()) {
        const vector = vectors[at];
        if (vector) await repo.setVector(part, vector);
      }
    }
  };
}

export type ArticleSearch = (scope: Scope, question: string, limit: number) => Promise<Found[]>;

/**
 * Searches in two ways at once: by words, which is exact, and by meaning, which also finds a question
 * in Hindi whose answer is in English. When the model for the meaning is away, words have to do.
 */
export function createArticleSearch(embed: Embedder | null, logger: Logger): ArticleSearch {
  return async (scope, question, limit) => {
    const parts = (await repo.listParts(scope)).map(({ articleId, title, text, vector }) => ({
      articleId: articleId.toString(),
      title,
      text,
      vector,
    }));
    const words = findByWords(question, parts, limit * 2);
    if (!embed || !parts.some(({ vector }) => vector)) return words.slice(0, limit);
    try {
      const [vector] = await embed([question]);
      const meaning = vector ? findByMeaning(vector, parts, limit * 2) : [];
      return fuse([words, meaning], limit);
    } catch (error) {
      logger.warn({ err: error }, 'articles were searched by their words alone');
      return words.slice(0, limit);
    }
  };
}
