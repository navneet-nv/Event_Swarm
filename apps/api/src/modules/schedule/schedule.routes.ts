import {
  CreateSessionSchema,
  PageQuerySchema,
  FindWaysSchema,
  PublishDraftsSchema,
  WaysSchema,
  PublishedDraftsSchema,
  RestoreScheduleSchema,
  ScheduleDiffSchema,
  ScheduleVersionPageSchema,
  SessionPageSchema,
  SessionSchema,
  UpdateSessionSchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './schedule.service.ts';
import { findWays } from './ways.service.ts';

const view = 'event:view';
const edit = 'event:edit';
const sessions = '/events/:eventId/sessions';
const versions = '/events/:eventId/schedule/versions';

export function addScheduleRoutes(route: OrgEndpoints): void {
  route.get(
    sessions,
    {
      summary: 'List sessions by time',
      allow: view,
      query: PageQuerySchema,
      response: SessionPageSchema,
    },
    ({ org, params, query }) => service.listSessions(org, params.eventId, query),
  );
  route.post(
    sessions,
    {
      summary: 'Add a session',
      allow: edit,
      body: CreateSessionSchema,
      response: SessionSchema,
      status: 201,
    },
    ({ org, params, body }) => service.createSession(org, params.eventId, body),
  );
  route.get(
    `${sessions}/:sessionId`,
    { summary: 'Read a session', allow: view, response: SessionSchema },
    ({ org, params }) => service.getSession(org, params.eventId, params.sessionId),
  );
  route.patch(
    `${sessions}/:sessionId`,
    {
      summary: 'Change a session',
      allow: edit,
      body: UpdateSessionSchema,
      response: SessionSchema,
    },
    ({ org, params, body }) => service.updateSession(org, params.eventId, params.sessionId, body),
  );
  route.delete(
    `${sessions}/:sessionId`,
    { summary: 'Delete a session', allow: edit },
    ({ org, params }) => service.deleteSession(org, params.eventId, params.sessionId),
  );

  route.post(
    '/events/:eventId/schedule/ways',
    {
      summary: 'Work out what else has to move. Nothing changes',
      allow: edit,
      body: FindWaysSchema,
      response: WaysSchema,
      notRepeatable: 'It is a question',
    },
    ({ org, params, body }) => findWays(org, params.eventId, body),
  );
  route.post(
    '/events/:eventId/schedule/publish',
    {
      summary: 'Publish all drafts at once',
      allow: edit,
      body: PublishDraftsSchema,
      response: PublishedDraftsSchema,
    },
    ({ org, params, body }) => service.publishDrafts(org, params.eventId, body.scheduleVersion),
  );
  route.get(
    versions,
    {
      summary: 'List the versions of the schedule, newest first',
      allow: edit,
      query: PageQuerySchema,
      response: ScheduleVersionPageSchema,
    },
    ({ org, params, query }) => service.listVersions(org, params.eventId, query),
  );
  route.get(
    `${versions}/:number`,
    {
      summary: 'Compare a version with the schedule of now',
      allow: edit,
      response: ScheduleDiffSchema,
    },
    ({ org, params }) => service.compareVersion(org, params.eventId, params.number),
  );
  route.post(
    `${versions}/:number/restore`,
    {
      summary: 'Go back to a version',
      allow: edit,
      body: RestoreScheduleSchema,
      response: ScheduleDiffSchema,
    },
    ({ org, params, body }) =>
      service.restoreVersion(org, params.eventId, params.number, body.scheduleVersion),
  );
}
