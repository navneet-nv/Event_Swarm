import {
  ArticleListSchema,
  ArticleSchema,
  CreateArticleSchema,
  HelplinePhoneSchema,
  HelplineSchema,
  OpenQuestionPageSchema,
  OpenQuestionQuerySchema,
  PageQuerySchema,
  SaveHelplineSchema,
  TalkNumbersSchema,
  TalkPageSchema,
  UpdateArticleSchema,
} from '@elswarm/shared';
import type { AppDependencies } from '../../app.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { incomingAddress } from '../calls/call-links.ts';
import * as service from './helpline.service.ts';
import { listTalks, readTalk, readTalkNumbers, TalkDetailSchema } from './talks.ts';

const allow = 'event:edit';
const helpline = '/events/:eventId/helpline';
const articles = '/events/:eventId/articles';
const questions = '/events/:eventId/open-questions';

type Dependencies = Pick<AppDependencies, 'env' | 'jobs' | 'voice'>;

export function addHelplineRoutes(route: OrgEndpoints, { env, jobs, voice }: Dependencies): void {
  route.get(
    `${helpline}/phone`,
    {
      summary: 'Get the address for a phone number that should lead to the helpline',
      allow,
      response: HelplinePhoneSchema,
    },
    async ({ org, params: { eventId } }) => {
      await service.getHelpline(org, eventId);
      const scope = { organizationId: org.id, eventId };
      return { address: voice.isConnected ? incomingAddress(env, scope) : null };
    },
  );
  route.get(
    '/events/:eventId/talks',
    {
      summary: 'List what visitors asked the helpline, newest first',
      allow,
      query: PageQuerySchema,
      response: TalkPageSchema,
    },
    ({ org, params, query }) => listTalks(org, params.eventId, query),
  );
  route.get(
    '/events/:eventId/talk-numbers',
    { summary: 'See how well the helpline does', allow, response: TalkNumbersSchema },
    ({ org, params }) => readTalkNumbers(org, params.eventId),
  );
  route.get(
    '/events/:eventId/talks/:conversationId',
    { summary: 'Read one talk with its steps and sources', allow, response: TalkDetailSchema },
    ({ org, params }) => readTalk(org, params.eventId, params.conversationId),
  );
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
