import {
  ArticleListSchema,
  ArticleSchema,
  CreateArticleSchema,
  HelplineSchema,
  OpenQuestionPageSchema,
  OpenQuestionQuerySchema,
  SaveHelplineSchema,
  UpdateArticleSchema,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './helpline.service.ts';

const allow = 'event:edit';
const helpline = '/events/:eventId/helpline';
const articles = '/events/:eventId/articles';
const questions = '/events/:eventId/open-questions';

export function addHelplineRoutes(route: OrgEndpoints, jobs: JobSender): void {
  route.get(
    helpline,
    { summary: 'Read how the helpline is set up', allow, response: HelplineSchema },
    ({ org, params }) => service.getHelpline(org, params.eventId),
  );
  route.patch(
    helpline,
    {
      summary: 'Set up the helpline',
      allow,
      body: SaveHelplineSchema,
      response: HelplineSchema,
    },
    ({ org, params, body }) => service.saveHelpline(org, params.eventId, body),
  );

  route.get(
    articles,
    { summary: 'List what the helpline knows', allow, response: ArticleListSchema },
    async ({ org, params }) => ({ data: await service.listArticles(org, params.eventId) }),
  );
  route.post(
    articles,
    {
      summary: 'Teach the helpline something',
      allow,
      body: CreateArticleSchema,
      response: ArticleSchema,
      status: 201,
    },
    ({ org, params, body }) => service.createArticle(org, params.eventId, body, jobs),
  );
  route.patch(
    `${articles}/:articleId`,
    { summary: 'Change an article', allow, body: UpdateArticleSchema, response: ArticleSchema },
    ({ org, params, body }) =>
      service.updateArticle(org, params.eventId, params.articleId, body, jobs),
  );
  route.delete(
    `${articles}/:articleId`,
    { summary: 'Delete an article', allow },
    ({ org, params }) => service.deleteArticle(org, params.eventId, params.articleId),
  );

  route.get(
    questions,
    {
      summary: 'List what visitors asked and the helpline did not know',
      allow,
      query: OpenQuestionQuerySchema,
      response: OpenQuestionPageSchema,
    },
    ({ org, params, query }) => service.listQuestions(org, params.eventId, query),
  );
  route.post(
    `${questions}/:questionId/answer`,
    {
      summary: 'Answer a question. The answer becomes an article',
      allow,
      body: CreateArticleSchema,
      response: ArticleSchema,
      status: 201,
    },
    ({ org, params, body }) =>
      service.answerQuestion(org, params.eventId, params.questionId, body, jobs),
  );
  route.delete(
    `${questions}/:questionId`,
    { summary: 'Put a question away', allow },
    ({ org, params }) => service.dismissQuestion(org, params.eventId, params.questionId),
  );
}
