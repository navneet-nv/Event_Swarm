import {
  CreateIssueSchema,
  IssueListSchema,
  IssueSchema,
  LiveSchema,
  SeenProblemSchema,
  UpdateIssueSchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './watch.service.ts';

const plan = 'event:edit';
/** Whoever is at the event sees what is broken first, also a volunteer at the door. */
const help = 'people:check-in';
const issues = '/events/:eventId/issues';

export function addWatchRoutes(route: OrgEndpoints): void {
  route.get(
    '/events/:eventId/live',
    {
      summary: 'See what is on, what is next and what needs somebody',
      allow: plan,
      response: LiveSchema,
    },
    ({ org, params }) => service.readLive(org, params.eventId),
  );
  route.post(
    '/events/:eventId/live/seen',
    { summary: 'Say that you look after a problem', allow: plan, body: SeenProblemSchema },
    ({ org, params, body }) => service.noteSeen(org, params.eventId, body.key),
  );
  route.get(
    issues,
    { summary: 'List what was reported', allow: help, response: IssueListSchema },
    async ({ org, params }) => ({ data: await service.listIssues(org, params.eventId) }),
  );
  route.post(
    issues,
    {
      summary: 'Report that something is wrong',
      allow: help,
      body: CreateIssueSchema,
      response: IssueSchema,
      status: 201,
    },
    ({ org, params, body }) => service.createIssue(org, params.eventId, body),
  );
  route.patch(
    '/issues/:issueId',
    {
      summary: 'Say that something is done, or that it is not',
      allow: help,
      body: UpdateIssueSchema,
      response: IssueSchema,
    },
    ({ org, params, body }) => service.setIssueDone(org, params.issueId, body.isDone),
  );
}
