import type {
  CreatedInvitation,
  Event,
  Me,
  Organization,
  Role,
  Room,
  Session,
} from '@elswarm/shared';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';

type Method = 'get' | 'post' | 'patch' | 'delete' | 'put';

/** The API as one signed-in person sees it. */
export function as(app: Express, user: string) {
  const call = (method: Method, path: string, body?: object) => {
    const req = request(app)[method](`/api/v1${path}`).set('x-test-user', user);
    return body ? req.send(body) : req;
  };
  const make = async <T>(path: string, body: object): Promise<T> => {
    const res = await call('post', path, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as T;
  };
  return { call, make };
}

export const EVENT = {
  name: 'Demo Fest',
  timezone: 'Asia/Kolkata',
  startsAt: '2027-03-01T09:00:00+05:30',
  endsAt: '2027-03-03T18:00:00+05:30',
};
/** A session on the first day, in Indian time. */
export const at = (start: string, end: string) => ({
  startsAt: `2027-03-01T${start}:00+05:30`,
  endsAt: `2027-03-01T${end}:00+05:30`,
});

/** The test sign-in gives everybody a verified address of this form. */
export const emailOf = (user: string) => `${user}@example.test`;

export async function invite(world: Pick<World, 'make' | 'org'>, user: string, role: Role) {
  const path = `/orgs/${world.org.id}/invitations`;
  return world.make<CreatedInvitation>(path, { email: emailOf(user), role });
}

/** Lets somebody into the organisation through an invitation, and returns their user ID. */
export async function join(
  app: Express,
  world: Pick<World, 'make' | 'org'>,
  user: string,
  role: Role,
) {
  const { token } = await invite(world, user, role);
  const res = await as(app, user).call('post', '/invitations/accept', { token });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ((await as(app, user).call('get', '/me')).body as Me).id;
}

/** One organisation with one of everything. */
export async function makeWorld(app: Express, user: string) {
  const { call, make } = as(app, user);
  const org = await make<Organization>('/orgs', { name: `Org of ${user}` });
  const event = await make<Event>(`/orgs/${org.id}/events`, EVENT);
  const base = `/orgs/${org.id}/events/${event.id}`;
  const room = await make<Room>(`${base}/rooms`, { name: 'Hall A', capacity: 300 });
  const session = await make<Session>(`${base}/sessions`, {
    title: 'Opening keynote',
    roomId: room.id,
    status: 'published',
    ...at('09:00', '10:00'),
  });
  const { id: userId } = (await call('get', '/me')).body as Me;
  return { user, userId, call, make, org, event, room, session, base };
}
export type World = Awaited<ReturnType<typeof makeWorld>>;
