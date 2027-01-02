import type { Issue, Live, Registration, TicketType } from '@elswarm/shared';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { createRunner } from '../src/agents/runner.ts';
import { createLogger } from '../src/lib/logger.ts';
import { ProposalModel } from '../src/modules/approvals/proposal.model.ts';
import { CallListModel, CallModel } from '../src/modules/calls/call.models.ts';
import { DoorModel, ScanModel } from '../src/modules/doors/door.models.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { addOpenQuestion } from '../src/modules/helpline/helpline.service.ts';
import { CampaignModel, DeliveryModel } from '../src/modules/messages/campaign.models.ts';
import { SessionModel } from '../src/modules/schedule/schedule.models.ts';
import { findProblems, type Situation } from '../src/modules/watch/rules.ts';
import { IssueModel } from '../src/modules/watch/watch.models.ts';
import { readLive } from '../src/modules/watch/watch.service.ts';
import { as, join, makeProposal, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const MINUTE = 60_000;
const NOW = new Date('2035-03-01T04:00:00.000Z'); // 09:30 in India
const at = (minutes: number) => new Date(+NOW + minutes * MINUTE);

describe('the rules', () => {
  const session = (changes: Partial<Situation['sessions'][number]> = {}) => ({
    id: 's1',
    title: 'Keynote',
    status: 'published' as const,
    startsAt: at(20),
    endsAt: at(80),
    room: 'Hall A',
    people: [{ name: 'Maya', isHere: true }],
    ...changes,
  });
  const quiet: Situation = {
    now: NOW,
    timezone: 'Asia/Kolkata',
    startsAt: at(-60),
    endsAt: at(600),
    sessions: [session(), session({ id: 's2', people: [], startsAt: at(-10) })],
    waiting: [{ id: 'p', since: at(-5) }],
    calls: [{ id: 'c', name: 'Maya', result: 'yes', note: 'Will come', wasReached: true }],
    undelivered: [],
    doors: [
      { id: 'd1', name: 'Gate', lastSeenAt: at(-1), letIn: 40 },
      { id: 'd2', name: 'Not used yet', lastSeenAt: at(-90), letIn: 0 },
    ],
    issues: [{ id: 'i', title: 'No tape', place: '', isUrgent: false, since: at(-10) }],
    openQuestions: 2,
  };

  it('say nothing when everything is fine', () => {
    expect(findProblems(quiet)).toEqual([]);
  });

  it('find all of twelve planted problems, the most urgent first, and nothing else', () => {
    const planted: Situation = {
      ...quiet,
      sessions: [
        ...quiet.sessions,
        session({ id: 'a', title: 'Git', room: null, startsAt: at(45) }),
        session({ id: 'b', title: 'AI', room: null, startsAt: at(300) }),
        session({ id: 'c', title: 'Draft', status: 'draft', startsAt: at(100) }),
        session({ id: 'd', title: 'Panel', people: [{ name: 'Ben', isHere: false }, { name: 'Asha', isHere: false }, { name: 'Host', isHere: null }] }),
      ],
      issues: [
        ...quiet.issues,
        { id: 'x', title: 'Smoke', place: 'Hall B', isUrgent: true, since: at(-1) },
        { id: 'y', title: 'No chairs', place: '', isUrgent: false, since: at(-40) },
      ],
      calls: [
        ...quiet.calls,
        { id: 'e', name: 'Ravi', result: 'no', note: 'He is ill.', wasReached: true },
        { id: 'f', name: 'Dev', result: null, note: null, wasReached: false },
      ],
      waiting: [{ id: 'p', since: at(-20) }, { id: 'q', since: at(-50) }],
      undelivered: [{ id: 'm', subject: 'News', count: 3 }],
      doors: [...quiet.doors, { id: 'g', name: 'Side gate', lastSeenAt: at(-25), letIn: 12 }],
      openQuestions: 4,
    };
    expect(findProblems(planted).map(({ urgency, text }) => `${urgency}: ${text}`)).toEqual([
      'now: “Git” starts at 10:15 and has no room.',
      'now: “Panel” starts at 09:50, and Ben and Asha are not here yet.',
      'now: Smoke (Hall B)',
      'now: On the phone, Ravi said no. He is ill.',
      'soon: “AI” starts at 14:30 and has no room.',
      'soon: “Draft” would start at 11:10, but it is still a draft. Visitors do not see it.',
      'soon: Open for more than half an hour: No chairs',
      'soon: Dev did not answer the phone.',
      'soon: 2 suggestions wait for a decision, since 08:40.',
      'soon: The phone at “Side gate” was last heard of at 09:05. It may have no internet or an empty battery.',
      'note: “News” may not have reached 3 people.',
      'note: Visitors have 4 questions that the helpline cannot answer.',
    ]);
    const keys = findProblems(planted).map(({ key }) => key);
    expect(new Set(keys).size).toBe(12);
    // Five minutes later they are the same problems
    expect(findProblems({ ...planted, now: at(5) }).map(({ key }) => key)).toEqual(expect.arrayContaining(keys));
  }); // prettier-ignore

  it('are silent long before the event and after it', () => {
    const bad = { ...quiet, sessions: [session({ room: null })] };
    expect(findProblems(bad)).toHaveLength(1);
    expect(findProblems({ ...bad, startsAt: at(25 * 60), endsAt: at(30 * 60) })).toEqual([]);
    expect(findProblems({ ...bad, endsAt: at(-1) })).toEqual([]);
  });
});

describe('the day of the event', () => {
  useTestDb();
  const app = testApp();
  let world: World;
  const live = async (now = NOW) => readLive({ id: world.org.id, role: 'owner', userId: world.userId }, world.event.id, now); // prettier-ignore
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
    // The keynote is from 09:00 to 10:00
    await EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { startsAt: at(-120) }); // prettier-ignore
  });
  const texts = ({ problems }: Live) => problems.map(({ text }) => text);

  it('shows what is on and what comes next, with rooms and people, and no drafts', async () => {
    const { rooms: _, ...times } = { rooms: 0, startsAt: at(40), endsAt: at(90) };
    await SessionModel.create([
      { organizationId: world.org.id, eventId: world.event.id, title: 'Workshop', roomId: world.room.id, status: 'published', people: [], ...times },
      { organizationId: world.org.id, eventId: world.event.id, title: 'Secret', roomId: null, status: 'draft', people: [], ...times },
    ]); // prettier-ignore
    const shown = await live();
    expect(shown.now).toMatchObject([
      { title: 'Opening keynote', room: 'Hall A', people: ['Dr. Maya Patel'] },
    ]);
    expect(shown.next).toMatchObject([{ title: 'Workshop' }]);
    expect(texts(shown)).toEqual([
      '“Secret” would start at 10:10, but it is still a draft. Visitors do not see it.',
    ]);
  });

  it('knows from tickets, calls, messages, doors and reports what is wrong', async () => {
    const scope = { organizationId: world.org.id, eventId: world.event.id };
    const type = await world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Speaker' });
    await world.make<Registration>(`${world.base}/registrations`, { ticketTypeId: type.id, name: 'Maya', email: 'maya-asha@example.test' }); // prettier-ignore
    const before = at(-60); // The keynote has not begun at 08:30
    const personId = world.speaker.id;
    const old = { createdAt: new Date(+before - 40 * MINUTE) };
    const [list] = await CallListModel.create([{ ...scope, say: 'x', language: 'en', by: world.userId, touchedAt: NOW, ...old }]);
    await CallModel.create([{ ...scope, listId: list?.id as string, personId, name: 'Ravi', status: 'done', result: 'no', note: 'He is ill.', changedAt: NOW }]);
    const [campaign] = await CampaignModel.create([{ ...scope, subject: 'News', text: 'x', by: world.userId, touchedAt: NOW, ...old }]);
    await DeliveryModel.create([{ organizationId: world.org.id, campaignId: campaign?.id as string, personId, name: 'x', address: 'x', status: 'failed' }]);
    const [door] = await DoorModel.create([{ ...scope, name: 'Gate', keyHash: 'a'.repeat(64), expiresAt: NOW, lastSeenAt: new Date(+before - 30 * MINUTE) }]);
    await ScanModel.create([{ ...scope, doorId: door?.id as string, scanId: 'x', at: before, wasLetIn: true, result: 'ok' }]);
    await IssueModel.create([{ ...scope, title: 'No light', place: 'Hall A', by: world.userId, ...old }]);
    await makeProposal(world);
    await ProposalModel.collection.updateMany({}, { $set: { createdAt: old.createdAt } });
    for (const question of ['Is there a lift?', 'Where are the toilets?', 'Is there Wi-Fi?']) await addOpenQuestion(scope, question);
    expect(texts(await live(before)).toSorted()).toEqual([
      '1 suggestion waits for a decision, since 07:50.',
      'On the phone, Ravi said no. He is ill.',
      'Open for more than half an hour: No light (Hall A)',
      'The phone at “Gate” was last heard of at 08:00. It may have no internet or an empty battery.',
      'Visitors have 3 questions that the helpline cannot answer.',
      '“News” may not have reached 1 person.',
      '“Opening keynote” starts at 09:00, and Dr. Maya Patel is not here yet.',
    ].toSorted());
  }); // prettier-ignore

  it('remembers who looks after a problem, and keeps it in the list', async () => {
    await SessionModel.updateOne({ organizationId: world.org.id, _id: world.session.id }, { roomId: null, startsAt: at(30), endsAt: at(90) }); // prettier-ignore
    const [problem] = (await live()).problems;
    expect(problem).toMatchObject({ urgency: 'now', seenBy: null, page: '' });
    await join(app, world, 'olga', 'organizer');
    const seen = (user: string) => as(app, user).call('post', `${world.base}/live/seen`, { key: problem?.key }); // prettier-ignore
    expect((await seen('olga')).status).toBe(204);
    // Whoever says it first
    await seen('asha');
    expect((await live()).problems).toMatchObject([{ key: problem?.key, seenBy: 'Test olga' }]);
    // At another time it is another problem
    await SessionModel.updateOne({ organizationId: world.org.id, _id: world.session.id }, { startsAt: at(40) }); // prettier-ignore
    expect((await live()).problems).toMatchObject([{ seenBy: null }]);
  });

  it('volunteers report what is broken, and everybody sees when it is done', async () => {
    await join(app, world, 'vik', 'checkin');
    const vik = as(app, 'vik');
    const path = `${world.base}/issues`;
    const light = await vik.make<Issue>(path, { title: 'No light', place: 'Hall A' });
    const smoke = await vik.make<Issue>(path, { title: 'Smoke', isUrgent: true });
    expect(light).toMatchObject({ by: 'Test vik', doneBy: null, isUrgent: false });
    const titles = async () =>
      ((await world.call('get', path)).body as { data: Issue[] }).data.map(({ title, doneBy }) => [title, doneBy]); // prettier-ignore
    expect(await titles()).toEqual([['Smoke', null], ['No light', null]]); // prettier-ignore
    const done = `/orgs/${world.org.id}/issues/${smoke.id}`;
    await world.call('patch', done, { isDone: true });
    expect(await titles()).toEqual([['No light', null], ['Smoke', 'Test asha']]); // prettier-ignore
    await world.call('patch', done, { isDone: false });
    expect(await titles()).toEqual([['Smoke', null], ['No light', null]]); // prettier-ignore
    expect((await vik.call('get', `${world.base}/live`)).status).toBe(403);
  });

  it('the assistant can say what needs somebody', async () => {
    // Now, because the assistant has the real clock
    await EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { startsAt: new Date(Date.now() - MINUTE) }); // prettier-ignore
    await IssueModel.create([{ organizationId: world.org.id, eventId: world.event.id, title: 'Smoke', isUrgent: true, by: new Types.ObjectId() }]); // prettier-ignore
    const model = scripted([['find_problems', {}]], 'There is smoke.');
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const runner = createRunner({ model, logger, dailyTokens: 10_000 });
    const { call } = as(testApp({}, { runner }), 'asha');
    const run = await call('post', `${world.base}/runs`, { text: 'How is it going?' });
    await call('get', `${world.base}/runs/${(run.body as { id: string }).id}/events`);
    expect(JSON.parse(model.requests[1]?.messages.at(-1)?.content ?? '')).toEqual({
      onNow: [],
      next: [],
      count: 1,
      problems: [{ urgency: 'now', text: 'Smoke', looksAfterIt: null }],
    });
    await runner.close();
  });
});
