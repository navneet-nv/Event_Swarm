import { toLocal, type Person, type Room, type Session, type Ways } from '@elswarm/shared';
import { Types } from 'mongoose';
import { beforeEach, expect, it } from 'vitest';
import { EventModel } from '../src/modules/events/event.models.ts';
import { RegistrationModel } from '../src/modules/tickets/ticket.models.ts';
import { at, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
let hallB: Room;
let talk: Session;
let lunch: Session;
/** The keynote of the world is from 9 to 10 in Hall A. */
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  hallB = await world.make<Room>(`${world.base}/rooms`, { name: 'Hall B', capacity: 500 });
  talk = await add('Git for teams', '10:00', '11:00');
  lunch = await add('Lunch', '12:00', '13:00');
});
const add = (title: string, from: string, to: string, more: object = {}) =>
  world.make<Session>(`${world.base}/sessions`, {
    title,
    roomId: world.room.id,
    status: 'published',
    ...at(from, to),
    ...more,
  });
const ask = (body: object, sessionId = world.session.id) =>
  world.call('post', `${world.base}/schedule/ways`, { sessionId, ...body });
const late = (time: string) => ({ startsAt: at(time, '23:00').startsAt });
const ways = async (body: object, sessionId?: string) => (await ask(body, sessionId)).body as Ways;
const shown = ({ options }: Ways) =>
  options.map(({ aims, changes }) => [
    aims,
    Object.fromEntries(
      changes.map(({ title, after }) => [
        title,
        `${toLocal(after.startsAt, world.event.timezone).slice(11)} ${after.roomId === hallB.id ? 'B' : 'A'}`,
      ]),
    ),
  ]);

it('shows each way once, with everything that it is best at', async () => {
  const found = await ways(late('09:30'));
  expect(shown(found)).toEqual([
    // Hall B is free, so nobody else has to move
    [['fewest', 'shortest'], { 'Opening keynote': '09:30 B' }],
    [['same_rooms'], { 'Opening keynote': '09:30 A', 'Git for teams': '10:30 A' }],
  ]);
  expect(found.options[1]).toMatchObject({ delayMinutes: 60, roomChanges: 0, affected: 0, dayEndsAt: null }); // prettier-ignore
  expect(found.unless).toBeNull();
});

it('gives a way that is accepted as it is, and changes nothing by itself', async () => {
  const before = (await world.call('get', `${world.base}/sessions`)).body as object;
  const { options, scheduleVersion } = await ways(late('09:30'));
  expect((await world.call('get', `${world.base}/sessions`)).body).toEqual(before);
  for (const { changes } of options) {
    const action = {
      kind: 'schedule.apply_changes',
      scheduleVersion,
      changes: changes.map(({ sessionId, after }) => ({ do: 'change', sessionId, set: after })),
    };
    const body = { eventId: world.event.id, action, reason: 'Late' };
    expect((await world.call('post', `/orgs/${world.org.id}/proposals`, body)).status).toBe(201);
  }
});

it('counts the people who have chosen what would move', async () => {
  const person = (code: string, status: 'confirmed' | 'cancelled', savedSessions: string[]) => ({ organizationId: world.org.id, eventId: world.event.id, ticketTypeId: world.room.id, name: 'x', searchText: 'x', status, code, savedSessions: savedSessions.map((id) => new Types.ObjectId(id)) }); // prettier-ignore
  await RegistrationModel.create([
    person('a', 'confirmed', [world.session.id, talk.id]),
    person('b', 'confirmed', [talk.id]),
    person('c', 'confirmed', [lunch.id]),
    person('d', 'cancelled', [talk.id]),
  ]);
  const { options } = await ways(late('09:30'));
  expect(options.map(({ affected }) => affected)).toEqual([1, 2]);
});

it('leaves alone what must stay, and says what would help when that is impossible', async () => {
  await world.call('delete', `${world.base}/rooms/${hallB.id}`);
  // The day ends with lunch at 13:00, and everything in the only hall moves by half an hour
  const keep = [lunch.id];
  expect(shown(await ways({ ...late('09:30'), keep }))).toEqual([
    [['fewest', 'shortest', 'same_rooms'], { 'Opening keynote': '09:30 A', 'Git for teams': '10:30 A' }],
  ]); // prettier-ignore
  // Another talk before lunch has to go behind it then, and the day gets longer than half an hour
  const second = await add('Second talk', '11:00', '12:00');
  expect((await ways({ ...late('09:30'), keep })).unless).toBe('It would work if the day went on until 14:00.'); // prettier-ignore
  await world.call('delete', `${world.base}/sessions/${second.id}`);
  const tooLate = await ways({ ...late('11:30'), keep });
  expect(tooLate).toMatchObject({ options: [], unless: 'It would work if one of the sessions that must stay could move.' }); // prettier-ignore
  const longer = await ways(late('11:30'));
  expect(longer.options).toHaveLength(1);
  expect(toLocal(longer.options[0]?.dayEndsAt ?? '', world.event.timezone).slice(11)).toBe('13:30');
  // The event itself is over by then
  await EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { endsAt: new Date(lunch.endsAt) }); // prettier-ignore
  expect(await ways(late('11:30'))).toMatchObject({ options: [], unless: expect.stringMatching(/^There is no way to do that on this day/) as string }); // prettier-ignore
});

it('does not touch what has begun, and nothing that is over', async () => {
  const scope = { organizationId: world.org.id, _id: world.event.id };
  const now = Date.now();
  const minutes = (n: number) => new Date(now + n * 60_000).toISOString();
  // Where it is noon now, so that all of this is on one day whenever the test runs
  const ahead = ((12 - new Date(now).getUTCHours() + 36) % 24) - 12;
  const timezone = ahead === 0 ? 'UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
  await EventModel.updateOne(scope, { timezone, startsAt: new Date(now - 86_400_000) });
  const running = await add('Running', '', '', { startsAt: minutes(-10), endsAt: minutes(50) });
  const next = await add('Next', '', '', { startsAt: minutes(50), endsAt: minutes(80) });
  expect((await ask({ startsAt: minutes(60) }, running.id)).body).toMatchObject({ type: 'urn:elswarm:problem:session-started' }); // prettier-ignore
  expect((await ask({ startsAt: minutes(-5) }, next.id)).body).toMatchObject({ type: 'urn:elswarm:problem:in-the-past' }); // prettier-ignore
  // With time left in the evening, so that the running one could go behind it if it were allowed to
  await add('Evening', '', '', { startsAt: minutes(200), endsAt: minutes(260) });
  // Into the one that is running: the other hall is the only way
  const { options } = await ways({ startsAt: minutes(20) }, next.id);
  for (const { changes } of options) {
    expect(changes.map(({ title, after }) => [title, after.roomId])).toEqual([['Next', hallB.id]]);
  }
});

it('takes no session, room or kept session of somebody else', async () => {
  const other = await makeWorld(app, 'eve');
  expect((await ask(late('09:30'), other.session.id)).status).toBe(404);
  expect((await ask({ ...late('09:30'), roomId: other.room.id })).status).toBe(404);
  const maya = await world.make<Person>(`/orgs/${world.org.id}/people`, { name: 'Ravi' });
  expect((await ask(late('09:30'), maya.id)).status).toBe(404);
});
