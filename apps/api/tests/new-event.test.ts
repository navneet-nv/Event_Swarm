import {
  TEMPLATES,
  toLocal,
  type Check,
  type Checklist,
  type Event,
  type Room,
  type Session,
  type TicketType,
} from '@elswarm/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { planSessions } from '../src/modules/events/templates.ts';
import { DoorModel } from '../src/modules/doors/door.models.ts';
import { RegistrationModel } from '../src/modules/tickets/ticket.models.ts';
import { at, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const ZONE = 'Asia/Kolkata';
const whole = (first: string, last: string) => ({
  timezone: ZONE,
  startsAt: `${first}T00:00:00+05:30`,
  endsAt: `${last}T23:59:00+05:30`,
});

describe('a template', () => {
  const plan = (template: (typeof TEMPLATES)[number], first: string, last: string) => {
    const { startsAt, endsAt } = whole(first, last);
    const when = { timezone: ZONE, startsAt: new Date(startsAt), endsAt: new Date(endsAt) };
    return planSessions(template, when, ['room-0', 'room-1', 'room-2']);
  };

  it.each(TEMPLATES)('%s never books a room twice, however long the event is', (template) => {
    for (const last of ['2035-03-01', '2035-03-02', '2035-03-03', '2035-03-05', '2035-12-31']) {
      const list = plan(template, '2035-03-01', last);
      expect(list.length).toBeGreaterThan(3);
      for (const one of list) {
        expect(Date.parse(one.endsAt)).toBeGreaterThan(Date.parse(one.startsAt));
        const clash = list.find(
          (other) =>
            other !== one &&
            other.roomId !== null &&
            other.roomId === one.roomId &&
            other.startsAt < one.endsAt &&
            one.startsAt < other.endsAt,
        );
        expect(clash, `${one.title} on ${one.startsAt}`).toBeUndefined();
      }
      // A term of ten months gets no thousand lunches, but its last day is there
      expect(list.length).toBeLessThan(200);
      expect(list.at(-1)?.startsAt.slice(0, 10)).toBe(last);
    }
  });

  it('leaves out what would be before the event begins', () => {
    const when = {
      timezone: ZONE,
      startsAt: new Date('2035-03-01T12:00:00+05:30'),
      endsAt: new Date('2035-03-01T18:00:00+05:30'),
    };
    const titles = planSessions('hackathon', when, []).map(({ title }) => title);
    expect(titles).not.toContain('Registration');
    expect(titles).toContain('Lunch');
  });
});

describe('a new event', () => {
  useTestDb();
  const app = testApp();
  let world: World;
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
  });
  const list = async <T>(path: string) =>
    ((await world.call('get', path)).body as { data: T[] }).data;
  const events = () => `/orgs/${world.org.id}/events`;
  const checks = async (base: string) => {
    const { items } = (await world.call('get', `${base}/checklist`)).body as Checklist;
    return items;
  };
  const done = async (base: string) =>
    (await checks(base)).filter(({ isDone }) => isDone).map(({ check }): Check => check);

  it('can begin with rooms and drafts, which nobody outside sees', async () => {
    const body = { name: 'Hack', ...whole('2035-03-01', '2035-03-02'), template: 'hackathon' };
    const event = await world.make<Event>(events(), body);
    expect(event).toMatchObject({ status: 'draft', scheduleVersion: 1 });
    const base = `${events()}/${event.id}`;
    expect((await list<Room>(`${base}/rooms`)).map(({ name }) => name)).toEqual(['Foyer', 'Main hall', 'Work area']); // prettier-ignore
    const sessions = await list<Session>(`${base}/sessions?limit=200`);
    expect(new Set(sessions.map(({ status }) => status))).toEqual(new Set(['draft']));
    expect(await done(base)).toEqual(['rooms', 'sessions', 'places']);
    const opening = sessions.find(({ title }) => title === 'Opening and rules');
    expect(toLocal(opening?.startsAt ?? '', ZONE)).toBe('2035-03-01T10:00');
    expect(sessions.filter(({ title }) => title === 'Lunch')).toHaveLength(2);
    expect(sessions.at(-1)?.title).toBe('Results and prizes');
    expect((await world.call('post', events(), { ...body, template: 'wedding' })).status).toBe(400);
  });

  it('has all its drafts published with one click, or none of them', async () => {
    const event = await world.make<Event>(events(), { name: 'Hack', ...whole('2035-03-01', '2035-03-01'), template: 'hackathon' }); // prettier-ignore
    const base = `${events()}/${event.id}`;
    const all = () => list<Session>(`${base}/sessions?limit=200`);
    const count = async () => (await all()).filter(({ status }) => status === 'published').length;
    const publish = (scheduleVersion: number) =>
      world.call('post', `${base}/schedule/publish`, { scheduleVersion });
    const [first, second] = await all();
    const roomId = first?.roomId ?? null;
    const { startsAt, endsAt } = first ?? {};
    // Two drafts may be in one room at the same time. Two published sessions may not.
    await world.call('patch', `${base}/sessions/${second?.id ?? ''}`, { version: 1, roomId, startsAt, endsAt }); // prettier-ignore
    // Somebody who still sees the version before has not seen what they would publish
    expect((await publish(1)).body).toMatchObject({
      type: 'urn:elswarm:problem:changed-by-others',
    });
    const clash = await publish(2);
    expect(clash.body).toMatchObject({ type: 'urn:elswarm:problem:room-taken' });
    expect(await count()).toBe(0);

    await world.call('patch', `${base}/sessions/${second?.id ?? ''}`, { version: 2, status: 'cancelled' }); // prettier-ignore
    const total = (await all()).length - 1;
    expect((await publish(3)).body).toEqual({ published: total });
    expect(await count()).toBe(total);
    expect((await publish(4)).body).toMatchObject({ type: 'urn:elswarm:problem:no-drafts' });
    // One version, so one click takes it back
    const back = await world.call('post', `${base}/schedule/versions/3/restore`, { scheduleVersion: 4 }); // prettier-ignore
    expect(back.status).toBe(200);
    expect(await count()).toBe(0);
  });

  it('has a checklist that follows what is really there', async () => {
    const empty = await world.make<Event>(events(), { name: 'Empty', ...whole('2035-03-01', '2035-03-01') }); // prettier-ignore
    const base = `${events()}/${empty.id}`;
    expect(await done(base)).toEqual([]);
    const room = await world.make<Room>(`${base}/rooms`, { name: 'Hall A' });
    expect(await done(base)).toEqual(['rooms']);
    const talk = await world.make<Session>(`${base}/sessions`, { title: 'Talk', ...at('11:00', '12:00') }); // prettier-ignore
    expect(await done(base)).toEqual(['rooms', 'sessions']);
    expect((await checks(base)).slice(2, 4)).toEqual([
      { check: 'places', isDone: false, left: 1 },
      { check: 'drafts', isDone: false, left: 1 },
    ]);
    await world.call('patch', `${base}/sessions/${talk.id}`, { version: 1, roomId: room.id, status: 'published' }); // prettier-ignore
    await world.call('patch', base, { version: 1, about: 'Come!', status: 'published' });
    expect(await done(base)).toEqual(['rooms', 'sessions', 'places', 'drafts', 'about', 'public']);
    const type = await world.make<TicketType>(`${base}/ticket-types`, { name: 'Visitor' });
    await world.make(`${base}/articles`, { title: 'Parking', text: 'Behind the gate' });
    // An article alone is not enough while the helpline is off
    expect(await done(base)).not.toContain('helpline');
    await world.call('patch', `${base}/helpline`, { isOn: true, name: 'Robo', greeting: 'Hi', style: '', hasVoice: false }); // prettier-ignore
    await world.make(`${base}/doors`, { name: 'Gate' });
    expect((await checks(base)).every(({ isDone }) => isDone)).toBe(true);
    await world.call('patch', `${base}/ticket-types/${type.id}`, { version: 1, isOpen: false });
    expect(await done(base)).not.toContain('tickets');
  });

  it('can be a copy of an old one, without anybody in it and with nothing public', async () => {
    const { base } = world;
    const { version } = (await world.call('get', base)).body as Event;
    await world.call('patch', base, { version, status: 'published', about: 'Every year' });
    const gone = await world.make<Session>(`${base}/sessions`, { title: 'Gone', ...at('15:00', '16:00') }); // prettier-ignore
    await world.call('patch', `${base}/sessions/${gone.id}`, { version: 1, status: 'cancelled' });
    const type = await world.make<TicketType>(`${base}/ticket-types`, { name: 'Visitor', limit: 50, pricePaise: 29_900 }); // prettier-ignore
    await world.make(`${base}/registrations`, { ticketTypeId: type.id, name: 'Ben' });
    await world.call('patch', `${base}/registration-form`, { questions: [{ id: 'food', label: 'Food?', kind: 'text', options: [], isRequired: false }] }); // prettier-ignore
    await world.call('patch', `${base}/helpline`, { isOn: true, name: 'Robo', greeting: 'Hi', style: '', hasVoice: true }); // prettier-ignore
    await world.make(`${base}/articles`, { title: 'Parking', text: 'Behind the gate' });
    await world.make(`${base}/doors`, { name: 'Gate' });

    const copied = await world.make<Event>(`${base}/copy`, { name: 'Next year', firstDay: '2036-02-28' }); // prettier-ignore
    expect(copied).toMatchObject({ name: 'Next year', status: 'draft', slug: null, about: 'Every year' }); // prettier-ignore
    expect(toLocal(copied.startsAt, copied.timezone).slice(0, 10)).toBe('2036-02-28');
    const next = `${events()}/${copied.id}`;
    const rooms = await list<Room>(`${next}/rooms`);
    expect(rooms.map(({ name }) => name)).toEqual([world.room.name]);
    expect(rooms[0]?.id).not.toBe(world.room.id);
    const [keynote, ...others] = await list<Session>(`${next}/sessions`);
    expect(others).toEqual([]);
    expect(keynote).toMatchObject({ title: world.session.title, status: 'draft', people: [], roomId: rooms[0]?.id }); // prettier-ignore
    const time = (iso = '') => toLocal(iso, copied.timezone).slice(11);
    expect(time(keynote?.startsAt)).toBe(time(world.session.startsAt));
    expect(await list<TicketType>(`${next}/ticket-types`)).toMatchObject([
      { name: 'Visitor', limit: 50, pricePaise: 29_900, isOpen: false, taken: 0 },
    ]);
    expect((await world.call('get', `${next}/registration-form`)).body).toMatchObject({ questions: [{ id: 'food' }] }); // prettier-ignore
    expect((await world.call('get', `${next}/helpline`)).body).toMatchObject({ isOn: false, name: 'Robo' }); // prettier-ignore
    expect(await list(`${next}/articles`)).toMatchObject([{ title: 'Parking' }]);
    const scope = { organizationId: world.org.id, eventId: copied.id };
    expect(await RegistrationModel.countDocuments(scope)).toBe(0);
    expect(await DoorModel.countDocuments(scope)).toBe(0);
    // The old one is as it was
    expect(await list<Session>(`${base}/sessions`)).toHaveLength(2);
  });

  it('keeps the time on the clock when the clocks have changed in between', async () => {
    const zone = { timezone: 'Europe/Berlin', startsAt: '2035-03-01T00:00:00+01:00', endsAt: '2035-03-01T23:59:00+01:00' }; // prettier-ignore
    const old = await world.make<Event>(events(), {
      name: 'Winter',
      ...zone,
      template: 'workshop',
    });
    const summer = await world.make<Event>(`${events()}/${old.id}/copy`, { name: 'Summer', firstDay: '2035-07-01' }); // prettier-ignore
    const [first] = await list<Session>(`${events()}/${summer.id}/sessions`);
    expect(first?.startsAt).toBe('2035-07-01T08:00:00.000Z');
  });
});
