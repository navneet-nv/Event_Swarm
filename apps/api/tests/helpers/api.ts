import type {
  ApplyChanges,
  CreateProposal,
  CreatedInvitation,
  Event,
  Me,
  Organization,
  Person,
  Proposal,
  Role,
  Room,
  Session,
  StoredFile,
} from '@elswarm/shared';
import { Agent } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';

type Method = 'get' | 'post' | 'patch' | 'delete' | 'put';

export const connections = new Agent({ keepAlive: true });
const addresses = new WeakMap<Express, string>();
/**
 * One server for each app, for as long as the test runs. supertest would start a new one for every request,
 * and Windows has only 16,000 ports, each of which rests for two minutes after it was used.
 */
export function addressOf(app: Express): string {
  let address = addresses.get(app);
  if (!address) {
    // Without a host name, because only then the port is known at once
    const server = app.listen(0);
    // Connections are used again. If the server closed one first, a request could get lost in it.
    server.keepAliveTimeout = 0;
    server.unref();
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    addresses.set(app, address);
  }
  return address;
}

/** The API as one signed-in person sees it. */
export function as(app: Express, user: string) {
  const call = (method: Method, path: string, body?: object) => {
    const req = request(addressOf(app))
      [method](`/api/v1${path}`)
      .agent(connections)
      .set('x-test-user', user);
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
  startsAt: '2035-03-01T09:00:00+05:30',
  endsAt: '2035-03-03T18:00:00+05:30',
};
/** A session on the first day, in Indian time. */
export const at = (start: string, end: string) => ({
  startsAt: `2035-03-01T${start}:00+05:30`,
  endsAt: `2035-03-01T${end}:00+05:30`,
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
  const created = await make<Event>(`/orgs/${org.id}/events`, EVENT);
  const base = `/orgs/${org.id}/events/${created.id}`;
  const room = await make<Room>(`${base}/rooms`, { name: 'Hall A', capacity: 300 });
  const speaker = await make<Person>(`/orgs/${org.id}/people`, {
    name: 'Dr. Maya Patel',
    email: `maya-${user}@example.test`,
  });
  const session = await make<Session>(`${base}/sessions`, {
    title: 'Opening keynote',
    roomId: room.id,
    status: 'published',
    people: [{ personId: speaker.id, part: 'speaker' }],
    ...at('09:00', '10:00'),
  });
  const { id: userId } = (await call('get', '/me')).body as Me;
  const event = (await call('get', base)).body as Event;
  return { user, userId, call, make, org, event, room, speaker, session, base };
}
export type World = Awaited<ReturnType<typeof makeWorld>>;

/** A proposal to move the keynote by one hour. */
export const moveKeynote = ({
  event,
  session,
}: World): CreateProposal & { action: ApplyChanges } => ({
  eventId: event.id,
  action: {
    kind: 'schedule.apply_changes',
    scheduleVersion: event.scheduleVersion,
    changes: [{ do: 'change', sessionId: session.id, set: at('10:00', '11:00') }],
  },
  reason: 'The speaker is late',
});
/** What a proposal would change in the schedule. */
export function changesOf({ preview }: Proposal) {
  if (preview.kind !== 'schedule.apply_changes') throw new Error(`a preview of ${preview.kind}`);
  return preview.changes;
}
export const makeProposal = (world: World) =>
  world.make<Proposal>(`/orgs/${world.org.id}/proposals`, moveKeynote(world));

/** For every route inside an organisation that takes one: a body that is accepted. */
export const bodiesFor = (
  world: World,
  { hash, action }: Proposal,
  file: Pick<StoredFile, 'id'>,
): Record<string, object> => ({
  'patch /members/:userId': { role: 'viewer', version: 1 },
  'post /invitations': { email: 'new@example.test', role: 'viewer' },
  'post /people': { name: 'New person' },
  'patch /people/:personId': { name: 'Stolen', version: 1 },
  'post /events': EVENT,
  'patch /events/:eventId': { name: 'Stolen', version: 1 },
  'post /events/:eventId/copy': { name: 'Stolen', firstDay: '2036-03-01' },
  'post /events/:eventId/schedule/publish': { scheduleVersion: 1 },
  'post /events/:eventId/schedule/ways': {
    sessionId: world.session.id,
    startsAt: at('11:00', '12:00').startsAt,
  },
  'post /events/:eventId/rooms': { name: 'Room X' },
  'patch /events/:eventId/rooms/:roomId': { name: 'Stolen' },
  'post /events/:eventId/sessions': { title: 'Stolen', ...at('11:00', '12:00') },
  'patch /events/:eventId/sessions/:sessionId': { title: 'Stolen', version: 1 },
  'post /events/:eventId/schedule/versions/:number/restore': { scheduleVersion: 1 },
  'post /events/:eventId/runs': { text: 'What is on?', conversationId: null },
  'post /events/:eventId/voice': { conversationId: null, language: 'multi' },
  'post /events/:eventId/access-keys': { name: 'My app' },
  'patch /events/:eventId/helpline': {
    isOn: true,
    name: 'Robo',
    greeting: 'Hello!',
    style: '',
    hasVoice: true,
  },
  'post /events/:eventId/articles': { title: 'Parking', text: 'Behind the gate.' },
  'patch /events/:eventId/articles/:articleId': { title: 'Stolen', text: 'x', version: 1 },
  'post /events/:eventId/open-questions/:questionId/answer': { title: 'Stolen', text: 'x' },
  'post /events/:eventId/ticket-types': { name: 'Stolen' },
  'patch /events/:eventId/ticket-types/:ticketTypeId': { name: 'Stolen', version: 1 },
  'post /events/:eventId/live/seen': { key: 'room:1' },
  'post /events/:eventId/issues': { title: 'Stolen' },
  'patch /issues/:issueId': { isDone: true },
  'patch /events/:eventId/contest': {
    isOn: true,
    maxTeamSize: 4,
    submissionsUntil: null,
    criteria: [],
  },
  'post /events/:eventId/certificates': { text: 'took part in' },
  'post /events/:eventId/budget/lines': { name: 'Stolen', plannedPaise: 100 },
  'patch /events/:eventId/budget/lines/:lineId': { name: 'Stolen', version: 1 },
  'post /expenses/:expenseId/decide': { version: 1, decision: 'declined' },
  'post /expenses/:expenseId/pay': { version: 1, paidOn: '2035-03-01' },
  'post /events/:eventId/sponsors': { name: 'Stolen' },
  'patch /sponsors/:sponsorId': { name: 'Stolen', version: 1 },
  'post /events/:eventId/judges': { name: 'Stolen' },
  'patch /events/:eventId/judges/:judgeId/conflicts': { teamIds: [] },
  'post /events/:eventId/doors': { name: 'Side gate' },
  'patch /events/:eventId/registration-form': { questions: [] },
  'post /files': { name: 'guests.csv', size: 10 },
  'post /imports': { fileId: file.id, kind: 'people', eventId: null },
  'post /imports/:importId/check': { columns: { name: 0 }, isDayFirst: true },
  'post /proposals': moveKeynote(world),
  'post /proposals/:proposalId/approve': { hash },
  'post /proposals/:proposalId/reject': { reason: 'Not now' },
  'post /proposals/:proposalId/replace': { action, reason: 'Better' },
});
