import { createHash, randomUUID } from 'node:crypto';
import type {
  CheckIns,
  CreatedDoor,
  Door,
  DoorState,
  Registration,
  Scan,
  Scanned,
  TicketType,
} from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { DoorModel, ScanModel } from '../src/modules/doors/door.models.ts';
import { RegistrationModel } from '../src/modules/tickets/ticket.models.ts';
import { as, join, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
let type: TicketType;
let gate: CreatedDoor;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  type = await world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Visitor' });
  gate = await open('Main gate');
});
const open = (name: string) => world.make<CreatedDoor>(`${world.base}/doors`, { name });
const guest = (name: string, ticketTypeId = type.id) =>
  world.make<Registration>(`${world.base}/registrations`, { ticketTypeId, name });
const phone = (key: string, method: 'get' | 'post', path: string, body?: object) => {
  const req = request(app)[method](`/api/v1/public/door${path}`).set('x-door', key);
  return body ? req.send(body) : req;
};
const scan = (changes: Partial<Scan>): Scan => ({
  id: randomUUID(),
  guestId: null,
  code: null,
  at: new Date().toISOString(),
  wasLetIn: true,
  ...changes,
});
const send = async (key: string, ...scans: Scan[]) => {
  const res = await phone(key, 'post', '/scans', { scans });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body as { results: Scanned[] }).results;
};
const list = async (key: string, query = '') => (await phone(key, 'get', query)).body as DoorState;
const checkIns = async () => (await world.call('get', `${world.base}/check-ins`)).body as CheckIns;

describe('a phone at the door', () => {
  it('gets what it needs to work without internet, and nothing private', async () => {
    const ben = await world.make<Registration>(`${world.base}/registrations`, {
      ticketTypeId: type.id,
      name: 'Ben',
      email: 'ben@example.test',
    });
    const state = await list(gate.key);
    expect(state).toMatchObject({
      door: 'Main gate',
      event: { id: world.event.id, name: 'Demo Fest', timezone: 'Asia/Kolkata' },
      guests: [
        {
          id: ben.id,
          hash: createHash('sha256').update(ben.code).digest('hex'),
          name: 'Ben',
          ticket: 'Visitor',
          status: 'confirmed',
          checkedInAt: null,
        },
      ],
    });
    const text = JSON.stringify(state);
    expect(text).not.toContain('ben@');
    expect(text).not.toContain(ben.code);
    // Afterwards only what has changed
    await RegistrationModel.collection.updateMany({}, { $set: { changedAt: new Date(0) } });
    expect((await list(gate.key, `?since=${state.at}`)).guests).toEqual([]);
    await world.call('post', `/orgs/${world.org.id}/registrations/${ben.id}/cancel`);
    expect((await list(gate.key, `?since=${state.at}`)).guests).toMatchObject([
      { name: 'Ben', status: 'cancelled' },
    ]);
  });

  it('has a key that is shown once, ends, and can be taken back at once', async () => {
    expect(await DoorModel.findOne({ organizationId: world.org.id }).lean()).not.toHaveProperty('key');
    const doors = async () =>
      ((await world.call('get', `${world.base}/doors`)).body as { data: Door[] }).data;
    expect(await doors()).toMatchObject([{ name: 'Main gate', lastSeenAt: null, letIn: 0 }]);
    await list(gate.key);
    expect((await doors())[0]?.lastSeenAt).not.toBeNull();
    for (const key of ['', 'eld_x', gate.key.slice(0, -1), gate.key.replace(world.org.id, 'f'.repeat(24))]) {
      expect((await phone(key, 'get', '')).status, key).toBe(401);
    }
    const old = await open('Old');
    await DoorModel.collection.updateOne({ name: 'Old' }, { $set: { expiresAt: new Date(0) } });
    expect((await phone(old.key, 'get', '')).status).toBe(401);
    await world.call('delete', `${world.base}/doors/${gate.id}`);
    const res = await phone(gate.key, 'post', '/scans', { scans: [scan({ code: 'A'.repeat(22) })] });
    expect(res.body).toMatchObject({
      status: 401,
      detail: 'This phone may not let people in any more. Ask for a new link.',
    });
  }); // prettier-ignore
});

describe('a ticket', () => {
  it('lets one person in, once', async () => {
    const ben = await guest('Ben');
    const first = scan({ code: ben.code });
    expect(await send(gate.key, first)).toMatchObject([
      { id: first.id, result: 'ok', guest: { name: 'Ben' } },
    ]);
    const again = await send(gate.key, scan({ guestId: ben.id, wasLetIn: false }));
    expect(again).toMatchObject([{ result: 'again', guest: { checkedInAt: first.at } }]);
    // The same scan, because the phone got no answer the first time
    expect(await send(gate.key, first)).toMatchObject([{ result: 'ok' }]);
    expect(await ScanModel.countDocuments({ organizationId: world.org.id })).toBe(2);
    expect(await checkIns()).toEqual({
      expected: 1,
      here: 1,
      byTicket: [{ name: 'Visitor', expected: 1, here: 1 }],
      doubles: [],
    });
  });

  it('scanned at the same moment by ten phones lets one of them open', async () => {
    const ben = await guest('Ben');
    const all = await Promise.all(
      Array.from({ length: 10 }, () => send(gate.key, scan({ code: ben.code }))),
    );
    expect(all.flat().filter(({ result }) => result === 'ok')).toHaveLength(1);
    expect((await checkIns()).here).toBe(1);
  });

  it('is refused when it was cancelled, never confirmed, invented, or of another event', async () => {
    const [gone, open] = [await guest('Gone'), await guest('Open')];
    await world.call('post', `/orgs/${world.org.id}/registrations/${gone.id}/cancel`);
    await RegistrationModel.updateOne({ organizationId: world.org.id, name: 'Open' }, { status: 'unconfirmed' });
    const eve = await makeWorld(app, 'eve');
    const theirs = await eve.make<TicketType>(`${eve.base}/ticket-types`, { name: 'Visitor' });
    const stranger = await eve.make<Registration>(`${eve.base}/registrations`, { ticketTypeId: theirs.id, name: 'Stranger' });
    const results = await send(
      gate.key,
      scan({ code: gone.code }),
      scan({ code: open.code }),
      scan({ code: 'A'.repeat(22) }),
      scan({ code: stranger.code }),
      scan({ guestId: stranger.id }),
    );
    expect(results.map(({ result }) => result)).toEqual(['not_valid', 'unconfirmed', 'unknown', 'unknown', 'unknown']);
    expect(results.at(-1)?.guest).toBeNull();
    expect((await checkIns()).here).toBe(0);
  }); // prettier-ignore

  it('used at two doors without internet is shown to a supervisor', async () => {
    const side = await open('Side gate');
    const ben = await guest('Ben');
    const [early, late] = ['2027-01-01T10:00:00.000Z', '2027-01-01T10:05:00.000Z'];
    await send(gate.key, scan({ guestId: ben.id, at: early }));
    // This phone has let Ben in as well, and only now finds out
    expect(await send(side.key, scan({ guestId: ben.id, at: late }))).toMatchObject([
      { result: 'again' },
    ]);
    expect((await checkIns()).doubles).toEqual([
      { name: 'Ben', at: late, door: 'Side gate', firstAt: early },
    ]);
  });

  it('500 that were scanned without internet all arrive once, however often they are sent', async () => {
    const values = Array.from({ length: 500 }, (_, n) => ({
      organizationId: world.org.id,
      eventId: world.event.id,
      ticketTypeId: type.id,
      code: `${n}`.padStart(22, 'x'),
      name: `Guest ${n}`,
      status: 'confirmed',
      searchText: 'x',
    }));
    const docs = await RegistrationModel.insertMany(values);
    const scans = docs.map(({ id }) => scan({ guestId: id }));
    const parts = Array.from({ length: 10 }, (_, n) => scans.slice(n * 50, n * 50 + 50));
    for (const part of [...parts, ...parts.slice(0, 3)]) {
      const results = await send(gate.key, ...part);
      expect(results.every(({ result }) => result === 'ok')).toBe(true);
    }
    expect(await checkIns()).toMatchObject({ expected: 500, here: 500 });
    const doors = await world.call('get', `${world.base}/doors`);
    expect((doors.body as { data: Door[] }).data).toMatchObject([{ letIn: 500 }]);
  }, 60_000);

  it('is checked in now when the clock of the phone is wrong', async () => {
    const [ben, carl] = [await guest('Ben'), await guest('Carl')];
    const before = Date.now();
    const results = await send(
      gate.key,
      scan({ guestId: ben.id, at: '2099-01-01T00:00:00.000Z' }),
      scan({ guestId: carl.id, at: '1999-01-01T00:00:00.000Z' }),
    );
    for (const { guest: one } of results) {
      expect(Date.parse(one?.checkedInAt ?? '')).toBeGreaterThanOrEqual(before);
      expect(Date.parse(one?.checkedInAt ?? '')).toBeLessThanOrEqual(Date.now());
    }
  });
});

it('somebody who only works at the door opens phones, and does not see who registered', async () => {
  await join(app, world, 'vik', 'checkin');
  const vik = as(app, 'vik');
  expect((await vik.call('post', `${world.base}/doors`, { name: 'Back' })).status).toBe(201);
  expect((await vik.call('get', `${world.base}/check-ins`)).status).toBe(200);
  expect((await vik.call('get', `${world.base}/registrations`)).status).toBe(403);
});

it('the phones of a deleted event stop working', async () => {
  await guest('Ben');
  await list(gate.key);
  await world.call('delete', world.base);
  expect((await phone(gate.key, 'get', '')).status).toBe(401);
});
