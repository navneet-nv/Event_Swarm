import {
  AssignmentSchema,
  ContestSchema,
  ContestSettingsSchema,
  CreatedJudgeSchema,
  CreateJudgeSchema,
  CreateTeamSchema,
  JoinTeamSchema,
  JudgeListSchema,
  JudgingSchema,
  MyTeamSchema,
  PublicResultsSchema,
  ResultsSchema,
  SaveProjectSchema,
  SaveScoreSchema,
  SetConflictsSchema,
  TeamListSchema,
} from '@elswarm/shared';
import type { OrgEndpoints, PublicEndpoints } from '../../lib/endpoint.ts';
import { requirePublicEvent } from '../public/public.service.ts';
import * as service from './contest.service.ts';

const allow = 'event:edit';
const contest = '/events/:eventId/contest';
const judges = '/events/:eventId/judges';

export function addContestRoutes(route: OrgEndpoints): void {
  route.get(
    contest,
    { summary: 'Read how the contest is set up', allow, response: ContestSchema },
    ({ org, params }) => service.readContest(org, params.eventId),
  );
  route.patch(
    contest,
    { summary: 'Set up the contest', allow, body: ContestSettingsSchema, response: ContestSchema },
    ({ org, params, body }) => service.saveContest(org, params.eventId, body),
  );
  route.get(
    '/events/:eventId/teams',
    { summary: 'List teams with what they have handed in', allow, response: TeamListSchema },
    async ({ org, params }) => ({ data: await service.listTeams(org, params.eventId) }),
  );
  route.get(
    judges,
    { summary: 'List judges and how far they are', allow, response: JudgeListSchema },
    async ({ org, params }) => ({ data: await service.listJudges(org, params.eventId) }),
  );
  route.post(
    judges,
    {
      summary: 'Add a judge. Their key is shown only now',
      allow,
      body: CreateJudgeSchema,
      response: CreatedJudgeSchema,
      status: 201,
      notRepeatable: 'The answer has a secret in it, which should not be kept',
    },
    ({ org, params, body }) => service.addJudge(org, params.eventId, body.name),
  );
  route.delete(
    `${judges}/:judgeId`,
    { summary: 'Remove a judge with their scores', allow },
    ({ org, params }) => service.removeJudge(org, params.eventId, params.judgeId),
  );
  route.patch(
    `${judges}/:judgeId/conflicts`,
    { summary: 'Say which teams a judge must not get', allow, body: SetConflictsSchema },
    ({ org, params, body }) =>
      service.setConflicts(org, params.eventId, params.judgeId, body.teamIds),
  );
  route.post(
    `${contest}/assign`,
    { summary: 'Share the projects out to the judges', allow, response: AssignmentSchema },
    ({ org, params }) => service.assignJudges(org, params.eventId),
  );
  route.get(
    `${contest}/results`,
    { summary: 'Work out the results', allow, response: ResultsSchema },
    ({ org, params }) => service.readResults(org, params.eventId),
  );
  route.post(
    `${contest}/confirm`,
    {
      summary: 'Say that the results are right. Two people lock them',
      allow,
      response: ContestSchema,
    },
    ({ org, params }) => service.confirmResults(org, params.eventId),
  );
  route.post(
    `${contest}/unconfirm`,
    { summary: 'Take a confirmation back before the second one', allow, response: ContestSchema },
    ({ org, params }) => service.unconfirmResults(org, params.eventId),
  );
  route.post(
    `${contest}/publish`,
    { summary: 'Show the locked results to everybody', allow, response: ContestSchema },
    ({ org, params }) => service.publishResults(org, params.eventId),
  );
}

export function addPublicContestRoutes(route: PublicEndpoints): void {
  route.get(
    '/events/:slug/results',
    { summary: 'Read the results of a contest', response: PublicResultsSchema },
    async ({ params }) => {
      const event = await requirePublicEvent(params.slug);
      const organizationId = event.organizationId.toString();
      return service.readPublicResults({ organizationId, eventId: event._id.toString() });
    },
  );

  // With a ticket
  const team = '/tickets/:code/team';
  const response = MyTeamSchema;
  route.get(team, { summary: 'Read my team', response }, ({ params }) =>
    service.readMyTeam(params.code),
  );
  route.post(
    team,
    { summary: 'Make a team', body: CreateTeamSchema, response },
    ({ params, body }) => service.createTeam(params.code, body.name),
  );
  route.post(
    `${team}/join`,
    { summary: 'Join a team with its code', body: JoinTeamSchema, response },
    ({ params, body }) => service.joinTeam(params.code, body.code),
  );
  route.post(`${team}/leave`, { summary: 'Leave my team', response }, ({ params }) =>
    service.leaveTeam(params.code),
  );
  route.post(
    `${team}/project`,
    { summary: 'Save our project, or hand it in', body: SaveProjectSchema, response },
    ({ params, body }) => service.saveProject(params.code, body),
  );

  // With the key of a judge
  route.get(
    '/judge',
    { summary: 'Read what I have to judge', response: JudgingSchema },
    async ({ req }) => service.readJudging(await service.requireJudge(req.get('x-judge'))),
  );
  route.post(
    '/judge/teams/:teamId/score',
    { summary: 'Score a project', body: SaveScoreSchema },
    async ({ req, params, body }) =>
      service.saveScore(await service.requireJudge(req.get('x-judge')), params.teamId, body),
  );
}
