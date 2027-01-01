import type { Event, Person, Session } from '@elswarm/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { at, EVENT, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const people = () => `/orgs/${world.org.id}/people`;
const addPerson = (body: object) => world.call('post', people(), body);
const search = async (q: string) => {
  const res = await world.call('get', `${people()}?q=${encodeURIComponent(q)}`);
  return (res.body as { data: Person[] }).data.map(({ name }) => name);
};
/** A talk of the speaker of this world, in a room of its own. */
const talk = (change: object = {}, base = world.base) =>
  world.call('post', `${base}/sessions`, {
    title: 'Second talk',
    status: 'published',
    people: [{ personId: world.speaker.id, part: 'speaker' }],
    ...at('09:30', '10:30'),
    ...change,
  });
const secondEvent = async () => {
  const event = await world.make<Event>(`/orgs/${world.org.id}/events`, {
    ...EVENT,
    name: 'Other',
  });
  return `/orgs/${world.org.id}/events/${event.id}`;
};

describe('people', () => {
  it('are one for each address, however it is written', async () => {
    const first = await addPerson({ name: 'Asha', email: ' Asha@Example.test ' });
    expect(first.body).toMatchObject({ email: 'asha@example.test', phone: null, version: 1 });
    const again = await addPerson({ name: 'Asha V', email: 'ASHA@example.test' });
    expect(again.status).toBe(409);
    // Two people without an address are two people
    expect((await addPerson({ name: 'Ben' })).status).toBe(201);
    expect((await addPerson({ name: 'Ben' })).status).toBe(201);
    const ben = (await addPerson({ name: 'Ben', email: 'ben@example.test' })).body as Person;
    const path = `${people()}/${ben.id}`;
    const clash = { email: 'asha@example.test', version: 1 };
    expect((await world.call('patch', path, clash)).status).toBe(409);
  });

  it('are found by a part of the name or address, in any script', async () => {
    await addPerson({ name: 'आशा वर्मा' });
    await addPerson({ name: 'José (MC)', email: 'jose@radio.test' });
    expect(await search('वर्मा')).toEqual(['आशा वर्मा']);
    expect(await search('JOS')).toEqual(['José (MC)']);
    expect(await search('radio.test')).toEqual(['José (MC)']);
    // Typed signs are text, not a pattern
    expect(await search('(MC)')).toEqual(['José (MC)']);
    expect(await search('.*')).toEqual([]);
    expect(await search('')).toHaveLength(3);
  });

  it('keep what a change does not mention, and refuse an old version', async () => {
    const asha = (await addPerson({ name: 'Asha', phone: '+91 98765 43210' })).body as Person;
    const path = `${people()}/${asha.id}`;
    const res = await world.call('patch', path, { name: 'Asha Rao', version: 1 });
    expect(res.body).toEqual({ ...asha, name: 'Asha Rao', version: 2 });
    expect(await search('rao')).toEqual(['Asha Rao']);
    expect((await world.call('patch', path, { phone: null, version: 1 })).status).toBe(409);
    expect((await world.call('patch', path, { phone: null, version: 2 })).body).toMatchObject({
      phone: null,
    });
  });

  it.each([
    { name: ' ' },
    { name: 'A', email: 'nope' },
    { name: 'A', phone: 'call me' },
    { name: 'A', vip: true },
  ])('refuse %j', async (body) => {
    expect((await addPerson(body)).status).toBe(400);
  });

  it('cannot be deleted while a session needs them', async () => {
    const path = `${people()}/${world.speaker.id}`;
    const res = await world.call('delete', path);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      detail: 'Dr. Maya Patel is in a session. Take them out of it first.',
    });
    const session = `${world.base}/sessions/${world.session.id}`;
    await world.call('patch', session, { people: [], version: 1 });
    expect((await world.call('delete', path)).status).toBe(204);
    expect((await world.call('get', path)).status).toBe(404);
  });
});

describe('a speaker at one time', () => {
  it('is shown with the session', () => {
    expect(world.session.people).toEqual([
      { personId: world.speaker.id, name: 'Dr. Maya Patel', part: 'speaker' },
    ]);
  });

  it('is refused to a second session, and says who and where', async () => {
    const res = await talk();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      detail: 'Dr. Maya Patel is in “Opening keynote” at that time.',
    });
    const elsewhere = await talk({ title: 'Away' }, await secondEvent());
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body).toMatchObject({
      detail: expect.stringContaining('in another event') as string,
    });
  });

  it.each([
    ['right after', at('10:00', '11:00')],
    ['as a draft', { status: 'draft' }],
    ['without them', { people: [] }],
  ])('is free %s', async (_label, change) => {
    expect((await talk(change)).status).toBe(201);
  });

  it('is checked when they are added to a session that is already published', async () => {
    const other = (await talk({ people: [] })).body as Session;
    const res = await world.call('patch', `${world.base}/sessions/${other.id}`, {
      people: [{ personId: world.speaker.id, part: 'judge' }],
      version: 1,
    });
    expect(res.status).toBe(409);
  });

  it('goes to one of 12 sessions in two events that ask at the same moment', async () => {
    const other = await secondEvent();
    const answers = await Promise.all(
      Array.from({ length: 12 }, (_, n) =>
        talk({ title: `Talk ${n}`, ...at('12:00', '13:00') }, n % 2 ? other : world.base),
      ),
    );
    expect(answers.filter(({ status }) => status === 201)).toHaveLength(1);
    expect(answers.filter(({ status }) => status === 409)).toHaveLength(11);
  });

  it('cannot be in a session twice, or disappear while being booked', async () => {
    const twice = ['speaker', 'host'].map((part) => ({ personId: world.speaker.id, part }));
    expect((await talk({ people: twice, ...at('12:00', '13:00') })).status).toBe(400);

    const guest = (await addPerson({ name: 'Guest' })).body as Person;
    const [booked, deleted] = await Promise.all([
      talk({ people: [{ personId: guest.id, part: 'host' }], ...at('14:00', '15:00') }),
      world.call('delete', `${people()}/${guest.id}`),
    ]);
    const left = await PersonModel.countDocuments({ organizationId: world.org.id, name: 'Guest' });
    expect([booked.status, deleted.status, left]).toEqual(
      booked.status === 201 ? [201, 409, 1] : [404, 204, 0],
    );
  });
});
