import type { Session } from '@elswarm/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuditModel } from '../src/modules/audit/audit.model.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { RevisionModel, SessionModel } from '../src/modules/schedule/schedule.models.ts';
import { at, EVENT, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const add = (change: object) =>
  world.call('post', `${world.base}/sessions`, {
    title: 'Talk',
    roomId: world.room.id,
    status: 'published',
    ...at('10:00', '11:00'),
    ...change,
  });
const change = (session: Session, body: object) =>
  world.call('patch', `${world.base}/sessions/${session.id}`, {
    version: session.version,
    ...body,
  });
const published = () =>
  SessionModel.countDocuments({ organizationId: world.org.id, status: 'published' });

describe('a room at one time', () => {
  it('is refused to a second session, and says who has it', async () => {
    const res = await add(at('09:59', '11:00'));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      detail: 'Hall A is taken at that time by “Opening keynote”.',
    });
  });

  it.each([
    ['right after', at('10:00', '11:00')],
    ['as a draft', { ...at('09:00', '10:00'), status: 'draft' }],
    ['as cancelled', { ...at('09:00', '10:00'), status: 'cancelled' }],
    ['without a room', { ...at('09:00', '10:00'), roomId: null }],
    // The same clock time, but two hours later in the world
    [
      'at the same clock time elsewhere',
      { startsAt: '2027-03-01T09:00:00+03:30', endsAt: '2027-03-01T10:00:00+03:30' },
    ],
  ])('is free %s', async (_label, session) => {
    expect((await add(session)).status).toBe(201);
  });

  it('is checked again when a session is published, moved or made longer', async () => {
    const draft = (await add({ status: 'draft', ...at('09:30', '10:30') })).body as Session;
    expect((await change(draft, { status: 'published' })).status).toBe(409);
    const later = (await add(at('11:00', '12:00'))).body as Session;
    expect((await change(later, at('09:30', '10:30'))).status).toBe(409);
    expect((await change(world.session, { endsAt: at('09:00', '11:30').endsAt })).status).toBe(409);
    // A session never clashes with itself
    expect((await change(world.session, { title: 'Renamed' })).status).toBe(200);
  });

  it('is free again after a cancellation', async () => {
    expect((await change(world.session, { status: 'cancelled' })).status).toBe(200);
    expect((await add(at('09:00', '10:00'))).status).toBe(201);
  });

  it('goes to exactly one of 20 people who ask at the same moment', async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, n) => add({ title: `Talk ${n}`, ...at('12:00', '13:00') })),
    );
    const statuses = answers.map(({ status }) => status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    expect(await published()).toBe(2);
  });

  it('goes to one of 10 drafts that are published at the same moment', async () => {
    const drafts = await Promise.all(
      Array.from({ length: 10 }, async (_, n) => {
        const res = await add({ title: `Draft ${n}`, status: 'draft', ...at('12:00', '13:00') });
        return res.body as Session;
      }),
    );
    const answers = await Promise.all(drafts.map((d) => change(d, { status: 'published' })));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(await published()).toBe(2);
  });
});

describe('two people editing one session', () => {
  it('the second one is told, and nothing is lost', async () => {
    expect((await change(world.session, { title: 'First' })).body).toMatchObject({ version: 2 });
    const second = await change(world.session, { title: 'Second' });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({
      detail: expect.stringContaining('Somebody else') as string,
    });
    const saved = await SessionModel.findOne({ organizationId: world.org.id });
    expect(saved?.title).toBe('First');
  });

  it('only one of 10 changes at the same moment is saved', async () => {
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, n) => change(world.session, { title: `T${n}` })),
    );
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
  });
});

it('refuses times that make no sense, also against the saved ones', async () => {
  expect((await add(at('12:00', '11:00'))).status).toBe(400);
  expect((await change(world.session, { startsAt: at('10:00', '11:00').startsAt })).status).toBe(
    400,
  );
  const event = await world.call('patch', world.base, {
    endsAt: '2027-01-01T00:00:00Z',
    version: 1,
  });
  expect(event.status).toBe(400);
});

it('two rooms of one event cannot share a name', async () => {
  const res = await world.call('post', `${world.base}/rooms`, { name: 'Hall A' });
  expect(res.status).toBe(409);
});

it('reads long lists page by page without losing or repeating any', async () => {
  // All start at the same time, where a careless page break loses rows
  const titles = Array.from({ length: 7 }, (_, n) => `Parallel ${n}`);
  for (const title of titles) await add({ title, roomId: null, ...at('12:00', '13:00') });
  const seen: string[] = [];
  let cursor = '';
  do {
    const res = await world.call(
      'get',
      `${world.base}/sessions?limit=3${cursor && `&cursor=${cursor}`}`,
    );
    const page = res.body as { data: Session[]; nextCursor: string | null };
    expect(page.data.length).toBeLessThanOrEqual(3);
    seen.push(...page.data.map((s) => s.title));
    cursor = page.nextCursor ?? '';
  } while (cursor);
  expect(seen).toEqual(['Opening keynote', ...titles]);
  expect((await world.call('get', `${world.base}/sessions?limit=201`)).status).toBe(400);
});

describe('the audit log', () => {
  const entries = () => AuditModel.find({ organizationId: world.org.id }).sort({ _id: 1 }).lean();

  it('has one entry for every change, with who did it', async () => {
    await change(world.session, { title: 'New' });
    const log = await entries();
    expect(log.map((e) => e.action)).toEqual([
      'organization.created',
      'event.created',
      'room.created',
      'person.created',
      'session.created',
      'session.updated',
    ]);
    expect(log.at(-1)).toMatchObject({
      subjectId: world.session.id,
      details: { fields: ['title'] },
    });
    expect(new Set(log.map((e) => e.actor)).size).toBe(1);
  });

  it('has nothing about a change that was refused', async () => {
    const before = (await entries()).length;
    await add(at('09:00', '10:00'));
    await world.call('post', `${world.base}/rooms`, { name: 'Hall A' });
    await change({ ...world.session, version: 9 }, { title: 'x' });
    expect(await entries()).toHaveLength(before);
    // The number that a refused change would have had is free again, so the history has no gaps
    const event = await EventModel.findOne({ organizationId: world.org.id });
    expect(event?.scheduleVersion).toBe(1);
    expect(await RevisionModel.countDocuments({ organizationId: world.org.id })).toBe(1);
  });
});

it('the same person may have several events', async () => {
  await world.make(`/orgs/${world.org.id}/events`, { ...EVENT, name: 'Second' });
  const res = await world.call('get', `/orgs/${world.org.id}/events?limit=1`);
  expect((res.body as { nextCursor: string | null }).nextCursor).not.toBeNull();
});
