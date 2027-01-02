import {
  can,
  ROLES,
  type Article,
  type BudgetLine,
  type CreatedAccessKey,
  type CreatedDoor,
  type CreatedFile,
  type CreatedJudge,
  type Expense,
  type FailedJob,
  type Import,
  type Issue,
  type OpenQuestion,
  type Permission,
  type Person,
  type Registration,
  type Room,
  type Run,
  type Sponsor,
  type TicketType,
} from '@elswarm/shared';
import { Readable } from 'node:stream';
import type { Express } from 'express';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { routesOf, type RouteInfo } from '../src/lib/endpoint.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { FileModel } from '../src/modules/files/file.model.ts';
import { addOpenQuestion } from '../src/modules/helpline/helpline.service.ts';
import { ImportModel } from '../src/modules/imports/import.models.ts';
import { noteFailedJob } from '../src/modules/jobs/failed-job.service.ts';
import { CallListModel, CallModel } from '../src/modules/calls/call.models.ts';
import { ExpenseModel } from '../src/modules/money/money.models.ts';
import { CampaignModel } from '../src/modules/messages/campaign.models.ts';
import { RunModel } from '../src/modules/runs/run.models.ts';
import { MembershipModel } from '../src/modules/organizations/organization.model.ts';
import {
  as,
  at,
  bodiesFor,
  invite,
  join as letIn,
  makeProposal,
  makeWorld,
  type World,
} from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app: Express = testApp();
type FullWorld = World & {
  /** Brings an import to the step that a route is for. */
  setImport: (route: string) => Promise<void>;
  ids: Record<string, string>;
  bodies: Record<string, object>;
};
let mine: FullWorld;
let theirs: FullWorld;

/** With everything that an address can name, each free to be changed or deleted. */
async function makeFullWorld(user: string): Promise<FullWorld> {
  const world = await makeWorld(app, user);
  // A second owner, so that the first one may leave
  const helperId = await letIn(app, world, `${user}-helper`, 'owner');
  const invitation = await invite(world, `${user}-friend`, 'viewer');
  const room = await world.make<Room>(`${world.base}/rooms`, { name: 'Spare room' });
  const person = await world.make<Person>(`/orgs/${world.org.id}/people`, { name: 'Spare person' });
  const proposal = await makeProposal(world);
  await noteFailedJob({
    id: `proposal.carry-out.${proposal.id}`,
    name: 'proposal.carry-out',
    data: { organizationId: world.org.id, proposalId: proposal.id },
    problem: 'It broke',
  });
  const { file } = await world.make<CreatedFile>(`/orgs/${world.org.id}/files`, {
    name: 'guests.csv',
    size: 3,
  });
  // As if it had arrived and was checked
  await FileModel.updateOne(
    { organizationId: world.org.id, _id: file.id },
    { status: 'ready', storageKey: 'nowhere' },
  );
  const imported = await world.make<Import>(`/orgs/${world.org.id}/imports`, {
    fileId: file.id,
    kind: 'people',
  });
  const setImport = async (route: string) => {
    const [, step = ''] = /^post \/imports\/:importId\/(\w+)$/.exec(route) ?? [];
    const states: Record<string, object> = {
      check: { status: 'matching', header: ['Name'] },
      apply: { status: 'checked', counts: { new: 1 } },
      undo: { status: 'done', counts: { new: 1 }, doneAt: new Date() },
    };
    const scope = { organizationId: world.org.id, _id: imported.id };
    if (states[step]) await ImportModel.updateOne(scope, { $set: states[step] });
  };
  const run = await world.make<Run>(`${world.base}/runs`, { text: 'What is on?' });
  // Until its last event, so that nothing of it happens during a test
  await world.call('get', `${world.base}/runs/${run.id}/events`);
  const key = await world.make<CreatedAccessKey>(`${world.base}/access-keys`, { name: 'My app' });
  const article = await world.make<Article>(`${world.base}/articles`, {
    title: 'Parking',
    text: 'Behind the gate.',
  });
  const scope = { organizationId: world.org.id, eventId: world.event.id };
  await addOpenQuestion(scope, 'Is there a lift?');
  const open = await world.call('get', `${world.base}/open-questions`);
  const [question] = (open.body as { data: OpenQuestion[] }).data;
  const [campaign] = await CampaignModel.create([
    { ...scope, subject: 'Hello', text: 'Hi', by: helperId, touchedAt: new Date() },
  ]);
  const [list] = await CallListModel.create([
    { ...scope, say: 'Hello', language: 'en', by: helperId, touchedAt: new Date() },
  ]);
  const [call] = await CallModel.create([
    {
      ...scope,
      listId: list?.id as string,
      personId: person.id,
      name: 'Spare person',
      status: 'done',
      changedAt: new Date(),
    },
  ]);
  const ticketType = await world.make<TicketType>(`${world.base}/ticket-types`, {
    name: 'Visitor',
  });
  const registration = await world.make<Registration>(`${world.base}/registrations`, {
    ticketTypeId: ticketType.id,
    name: 'A guest',
  });
  const unused = await world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Press' });
  const talk = await RunModel.create({
    ...scope,
    audience: 'visitor',
    conversationId: new Types.ObjectId(),
    by: new Types.ObjectId(),
    channel: 'text',
    text: 'Where can I park?',
    status: 'done',
    promptVersion: 'x',
    model: 'x',
    touchedAt: new Date(),
  });
  const issue = await world.make<Issue>(`${world.base}/issues`, { title: 'No light' });
  const line = await world.make<BudgetLine>(`${world.base}/budget/lines`, {
    name: 'Food',
    plannedPaise: 100,
  });
  const spare = await world.make<BudgetLine>(`${world.base}/budget/lines`, {
    name: 'Gifts',
    plannedPaise: 100,
  });
  const expense = await world.make<Expense>(`${world.base}/expenses`, {
    title: 'Lunch',
    lineId: line.id,
    amountPaise: 50,
  });
  const sponsor = await world.make<Sponsor>(`${world.base}/sponsors`, { name: 'ACME' });
  const { file: receipt } = await world.make<CreatedFile>(`/orgs/${world.org.id}/files`, {
    name: 'bill.jpg',
    size: 3,
  });
  const { key: storageKey } = await createDatabaseStorage().put(
    Readable.from(Buffer.from('jpg')),
    3,
  );
  await FileModel.updateOne(
    { organizationId: world.org.id, _id: receipt.id },
    { status: 'ready', storageKey },
  );
  await ExpenseModel.updateOne(
    { organizationId: world.org.id, _id: expense.id },
    { receiptId: receipt.id },
  );
  const judge = await world.make<CreatedJudge>(`${world.base}/judges`, { name: 'Ravi' });
  const door = await world.make<CreatedDoor>(`${world.base}/doors`, { name: 'Main gate' });
  const failed = await world.call('get', `/orgs/${world.org.id}/failed-jobs`);
  const [failedJob] = (failed.body as { data: FailedJob[] }).data;
  return {
    ...world,
    setImport,
    bodies: {
      ...bodiesFor(world, proposal, file),
      'post /events/:eventId/registrations': { ticketTypeId: unused.id, name: 'Stolen' },
      'post /events/:eventId/expenses': { title: 'Stolen', lineId: line.id, amountPaise: 5 },
      'post /events/:eventId/receipts/read': { receiptId: receipt.id },
      'post /expenses/:expenseId/receipt': { version: 1, receiptId: receipt.id },
    },
    ids: {
      orgId: world.org.id,
      eventId: world.event.id,
      sessionId: world.session.id,
      userId: helperId,
      invitationId: invitation.id,
      roomId: room.id,
      personId: person.id,
      proposalId: proposal.id,
      failedJobId: failedJob?.id ?? '',
      fileId: file.id,
      importId: imported.id,
      runId: run.id,
      keyId: key.id,
      articleId: article.id,
      questionId: question?.id ?? '',
      campaignId: campaign?.id as string,
      listId: list?.id as string,
      callId: call?.id as string,
      ticketTypeId: unused.id,
      registrationId: registration.id,
      doorId: door.id,
      judgeId: judge.id,
      issueId: issue.id,
      lineId: spare.id,
      expenseId: expense.id,
      sponsorId: sponsor.id,
      conversationId: talk.conversationId.toString(),
    },
  };
}
beforeEach(async () => {
  mine = await makeFullWorld('asha');
  theirs = await makeFullWorld('ben');
});

const inside = routesOf(app)
  .filter(({ path }) => path.startsWith('/orgs/:orgId'))
  .map((route) => ({
    ...route,
    name: `${route.method} ${route.path.replace('/orgs/:orgId', '')}`,
  }));

/** What these say for our own IDs here, because of something that has nothing to do with the owner. */
const OTHERWISE: Record<string, number> = {
  // The model of this test reads nothing, and nobody has approved this yet (tests/money.test.ts)
  'post /events/:eventId/receipts/read': 503,
  'post /expenses/:expenseId/pay': 409,
  // Somebody has paid for this event, so it has to stay (tests/delete-event.test.ts)
  'delete /events/:eventId': 409,
  // The requests before this one have changed the schedule (tests/new-event.test.ts)
  'post /events/:eventId/schedule/publish': 409,
  'post /proposals/:proposalId/practice': 400, // It is for calls, and this proposal is about the schedule
  'post /registrations/:registrationId/send': 503, // No email service is connected
  // Nobody has handed in or judged anything
  'post /events/:eventId/contest/assign': 400,
  'post /events/:eventId/contest/confirm': 400,
  'post /events/:eventId/contest/publish': 409,
};

/** Parameters that are not IDs, so there is nothing of somebody else to name. */
const PLAIN: Record<string, string> = { number: '0' };

const namesIn = (path: string) =>
  [...path.matchAll(/:(\w+)/g)].map(([, name]) => name ?? '').filter((name) => !(name in PLAIN));
const fill = (path: string, ids: Record<string, string>) =>
  path.replace(/:(\w+)/g, (_all, name: string) => {
    const value = PLAIN[name] ?? ids[name];
    if (!value) throw new Error(`Add ${name} to the ids of a world`);
    return value;
  });

describe('another organisation', () => {
  it('has every route in this test', () => {
    const withBody = inside.filter(({ spec }) => spec.body).map(({ name }) => name);
    expect(Object.keys(mine.bodies).toSorted()).toEqual(withBody.toSorted());
    expect(inside.length).toBeGreaterThan(20);
  });

  it.each(inside)('is a 404 for $name, with any one ID of theirs', async (route) => {
    const call = (ids: Record<string, string>) =>
      mine.call(route.method, fill(route.path, { ...mine.ids, ...ids }), mine.bodies[route.name]);

    for (const name of namesIn(route.path)) {
      const foreign = await call({ [name]: theirs.ids[name] ?? '' });
      expect(foreign.status, `with their ${name}`).toBe(404);
      // Nobody can tell whether it exists: it looks the same as an ID that was never used
      const missing = await call({ [name]: new Types.ObjectId().toString() });
      const strip = ({ instance: _, ...body }: Record<string, unknown>) => body;
      expect(strip(missing.body as Record<string, unknown>)).toEqual(
        strip(foreign.body as Record<string, unknown>),
      );
      expect((await call({ [name]: 'not-an-id' })).status).toBe(404);
    }
    // The same request with our own IDs works, so the 404s above were really about the owner
    await mine.setImport(route.name);
    const { status } = await call({});
    if (OTHERWISE[route.name]) expect(status).toBe(OTHERWISE[route.name]);
    else expect(status).toBeLessThan(300);
  });

  it.each(['room', 'person'])('cannot lend its %s', async (what) => {
    const theirsIn =
      what === 'room'
        ? { roomId: theirs.room.id }
        : { people: [{ personId: theirs.speaker.id, part: 'speaker' }] };
    const body = { title: 'X', ...theirsIn, ...at('11:00', '12:00') };
    for (const status of ['draft', 'published']) {
      const res = await mine.call('post', `${mine.base}/sessions`, { ...body, status });
      expect(res.status).toBe(404);
    }
    const path = `${mine.base}/sessions/${mine.session.id}`;
    expect((await mine.call('patch', path, { ...theirsIn, version: 1 })).status).toBe(404);
  });

  it('is not in any list', async () => {
    const orgs = await mine.call('get', '/orgs');
    expect(orgs.body).toEqual({ data: [mine.org] });
    const events = await mine.call('get', `/orgs/${mine.org.id}/events`);
    expect(events.body).toEqual({ data: [mine.event], nextCursor: null });
  });

  it('never mixes with ours in 60 requests at once', async () => {
    const worlds = [mine, theirs];
    await Promise.all(
      Array.from({ length: 60 }, async (_, n) => {
        const world = worlds[n % 2] as World;
        const res = await world.call('get', `/orgs/${world.org.id}/events`);
        expect(res.body).toEqual({ data: [world.event], nextCursor: null });
      }),
    );
  });
});

describe('members', () => {
  const me = () => ({ organizationId: mine.org.id, userId: mine.userId });

  it('are let in and out at once', async () => {
    const path = `/orgs/${mine.org.id}`;
    expect((await mine.call('get', path)).body).toEqual(mine.org);
    await MembershipModel.deleteOne(me());
    expect((await mine.call('get', path)).status).toBe(404);
  });

  it.each(ROLES)('%s can use exactly the routes that the role allows', async (role) => {
    await MembershipModel.updateOne(me(), { $set: { role } });
    const allowed = ({ allow }: RouteInfo) =>
      allow === 'every member' || can(role, allow as Permission);
    for (const route of inside.filter((candidate) => !allowed(candidate))) {
      const res = await mine.call(
        route.method,
        fill(route.path, mine.ids),
        mine.bodies[route.name],
      );
      expect(res.status, route.name).toBe(403);
    }
    for (const route of inside.filter((info) => allowed(info) && info.method === 'get')) {
      const res = await mine.call('get', fill(route.path, mine.ids));
      expect(res.status, route.name).toBe(200);
    }
  });

  it('must be signed in, for every route that is not for everybody', async () => {
    const { call } = as(app, '');
    const routes = routesOf(app);
    // Whoever adds one has to add it here as well
    const open = routes.filter(({ allow }) => allow === 'anybody');
    expect(open.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'get /public/events/:slug',
      'post /public/events/:slug/visits',
      'get /public/events/:slug/registration',
      'post /public/events/:slug/registration',
      'get /public/tickets/:code',
      'post /public/tickets/:code/confirm',
      'post /public/tickets/:code/pay',
      'post /public/tickets/:code/check',
      'post /public/tickets/:code/cancel',
      'get /public/door',
      'post /public/door/scans',
      'get /public/events/:slug/results',
      'get /public/tickets/:code/team',
      'post /public/tickets/:code/team',
      'post /public/tickets/:code/team/join',
      'post /public/tickets/:code/team/leave',
      'post /public/tickets/:code/team/project',
      'get /public/judge',
      'post /public/judge/teams/:teamId/score',
      'get /public/sponsor',
      'get /public/tickets/:code/day',
      'post /public/tickets/:code/saved',
      'post /public/tickets/:code/feedback',
      'get /public/tickets/:code/data',
      'post /public/tickets/:code/erase',
      'get /public/certificates/:certificate',
      'get /public/events/:slug/runs',
      'post /public/events/:slug/runs',
      'get /public/events/:slug/runs/:runId',
      'get /public/events/:slug/runs/:runId/events',
      'post /public/events/:slug/runs/:runId/cancel',
      'post /public/events/:slug/voice',
    ]);
    for (const { method, path } of routes.filter((route) => !open.includes(route))) {
      expect((await call(method, fill(path, mine.ids))).status, path).toBe(401);
    }
  });
});
