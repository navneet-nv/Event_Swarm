import type { Event, Room, ScheduleDiff, ScheduleVersion, Session } from '@elswarm/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { at, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const sessionsNow = async () => {
  const res = await world.call('get', `${world.base}/sessions`);
  return (res.body as { data: Session[] }).data;
};
/** Without the numbers that count changes: only what the schedule says. */
const said = async () =>
  (await sessionsNow())
    .map(({ version: _, ...session }) => session)
    .toSorted((a, b) => a.id.localeCompare(b.id));
const number = async () => ((await world.call('get', world.base)).body as Event).scheduleVersion;
const versions = async () => {
  const res = await world.call('get', `${world.base}/schedule/versions`);
  return (res.body as { data: ScheduleVersion[] }).data;
};
const compare = async (n: number) =>
  ((await world.call('get', `${world.base}/schedule/versions/${n}`)).body as ScheduleDiff).data;
const restore = (n: number, scheduleVersion: number) =>
  world.call('post', `${world.base}/schedule/versions/${n}/restore`, { scheduleVersion });
const add = (title: string, change: object) =>
  world.make<Session>(`${world.base}/sessions`, { title, status: 'published', ...change });
const change = (session: Session, body: object, version = session.version) =>
  world.call('patch', `${world.base}/sessions/${session.id}`, { version, ...body });
const remove = (session: Session) => world.call('delete', `${world.base}/sessions/${session.id}`);

describe('the history of a schedule', () => {
  it('has one number for each change, with who and what', async () => {
    const workshop = await add('Workshop', at('11:00', '12:00'));
    await change(workshop, { title: 'Git workshop', ...at('12:00', '13:00') });
    await change(world.session, { status: 'cancelled' });
    await remove(workshop);
    expect(await versions()).toMatchObject([
      { number: 5, by: 'Test asha', summary: ['“Git workshop” deleted'] },
      { number: 4, summary: ['“Opening keynote” cancelled'] },
      { number: 3, summary: ['“Git workshop” renamed from “Workshop”, moved'] },
      { number: 2, summary: ['“Workshop” added'] },
      { number: 1, summary: ['“Opening keynote” added'], restoredFrom: null },
    ]);
  });

  it('shows how each session was and is', async () => {
    const workshop = await add('Workshop', at('11:00', '12:00'));
    await change(world.session, { title: 'Keynote' });
    await change(world.session, { title: 'Big keynote' }, 2);
    await remove(workshop);
    expect(await compare(2)).toMatchObject([
      {
        sessionId: world.session.id,
        then: { title: 'Opening keynote' },
        now: { title: 'Big keynote' },
      },
      { sessionId: workshop.id, then: { title: 'Workshop' }, now: null },
    ]);
    // Since version 1 the workshop came and went, so it is no difference
    expect(await compare(1)).toHaveLength(1);
    expect(await compare(5)).toEqual([]);
    expect((await world.call('get', `${world.base}/schedule/versions/6`)).status).toBe(404);
  });

  it('can be restored to any version, and the restore can be undone', async () => {
    const states = [await said()];
    const room = await world.make<Room>(`${world.base}/rooms`, { name: 'Room B' });
    const workshop = await add('Workshop', { roomId: room.id, ...at('11:00', '12:00') });
    states.push(await said());
    await change(world.session, { ...at('15:00', '16:00'), people: [] });
    states.push(await said());
    await remove(workshop);
    states.push(await said());
    await add('Late show', at('20:00', '21:00'));
    states.push(await said());

    // states[n] is how it was at version n + 1
    for (const n of [1, 4, 2, 5, 3]) {
      const res = await restore(n, await number());
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({ data: [] });
      expect(await said()).toEqual(states[n - 1]);
    }
    expect((await versions())[0]).toMatchObject({ number: 10, restoredFrom: 3 });
    expect((await restore(0, 10)).status).toBe(200);
    expect(await said()).toEqual([]);
  });

  it('can swap two sessions back that now stand in each other’s way', async () => {
    const other = await add('Other', { roomId: world.room.id, ...at('10:00', '11:00') });
    const before = await said();
    await change(other, { ...at('12:00', '13:00') });
    await change(world.session, { ...at('10:00', '11:00') });
    await change(other, { ...at('09:00', '10:00') }, 2);
    expect((await restore(2, 5)).status).toBe(200);
    expect(await said()).toEqual(before);
  });

  it('is not restored over a change that the person has not seen', async () => {
    await change(world.session, { title: 'New' });
    expect((await restore(1, 1)).status).toBe(409);
    expect((await sessionsNow())[0]?.title).toBe('New');
    expect((await restore(1, 2)).status).toBe(200);
    // Somebody with the session still open from before is told as well
    expect((await change(world.session, { title: 'Old tab' }, 2)).status).toBe(409);
  });

  it('is refused when a speaker is busy elsewhere by now, and then nothing changes', async () => {
    await change(world.session, { ...at('15:00', '16:00') });
    const other = await world.make<Event>(`/orgs/${world.org.id}/events`, {
      name: 'Other',
      timezone: 'Asia/Kolkata',
      startsAt: world.event.startsAt,
      endsAt: world.event.endsAt,
    });
    await world.make(`/orgs/${world.org.id}/events/${other.id}/sessions`, {
      title: 'Elsewhere',
      status: 'published',
      people: [{ personId: world.speaker.id, part: 'speaker' }],
      ...at('09:00', '10:00'),
    });
    const before = await said();
    expect((await restore(1, 2)).status).toBe(409);
    expect(await said()).toEqual(before);
    expect(await number()).toBe(2);
  });

  it('is refused when nothing would change, or a room is gone', async () => {
    expect((await restore(1, 1)).status).toBe(409);
    await change(world.session, { roomId: null });
    await world.call('delete', `${world.base}/rooms/${world.room.id}`);
    expect((await restore(1, await number())).status).toBe(404);
  });
});

describe('deleting', () => {
  it('a room is refused while sessions are in it', async () => {
    const path = `${world.base}/rooms/${world.room.id}`;
    const res = await world.call('delete', path);
    expect(res.body).toMatchObject({
      status: 409,
      detail: 'Hall A has a session. Move them first.',
    });
    await remove(world.session);
    expect((await world.call('delete', path)).status).toBe(204);
  });

  it('an event takes everything in it, but only as a draft', async () => {
    await world.call('patch', world.base, { status: 'published', version: 1 });
    expect((await world.call('delete', world.base)).status).toBe(409);
    await world.call('patch', world.base, { status: 'draft', version: 2 });
    expect((await world.call('delete', world.base)).status).toBe(204);
    for (const path of ['', '/rooms', '/sessions', '/schedule/versions']) {
      expect((await world.call('get', `${world.base}${path}`)).status).toBe(404);
    }
    // The speaker belongs to the organisation, not to the event
    const person = `/orgs/${world.org.id}/people/${world.speaker.id}`;
    expect((await world.call('get', person)).status).toBe(200);
  });
});
