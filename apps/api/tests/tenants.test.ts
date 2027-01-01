import type { Express } from 'express';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { MembershipModel } from '../src/modules/organizations/organization.model.ts';
import { as, at, EVENT, invite, join as letIn, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app: Express = testApp();
type FullWorld = World & { helperId: string; invitationId: string };
let mine: FullWorld;
let theirs: FullWorld;
/** With a second owner, so that the first one may leave, and an open invitation. */
async function makeFullWorld(user: string): Promise<FullWorld> {
  const world = await makeWorld(app, user);
  const helperId = await letIn(app, world, `${user}-helper`, 'owner');
  const { id: invitationId } = await invite(world, `${user}-friend`, 'viewer');
  return { ...world, helperId, invitationId };
}
beforeEach(async () => {
  mine = await makeFullWorld('asha');
  theirs = await makeFullWorld('ben');
});

type Layer = {
  name?: string;
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
};
/** Every route in the app, found by walking the routers, so a new one cannot be left out. */
function routesOf(stack: Layer[]): { method: string; path: string }[] {
  return stack.flatMap((layer) => {
    const { route } = layer;
    if (route) return Object.keys(route.methods).map((method) => ({ method, path: route.path }));
    return layer.handle.stack ? routesOf(layer.handle.stack) : [];
  });
}
const allRoutes = routesOf((app as unknown as { router: { stack: Layer[] } }).router.stack);

/** What each parameter is called in a World. A new parameter has to be added here. */
const ids = (world: FullWorld): Record<string, string> => ({
  orgId: world.org.id,
  eventId: world.event.id,
  sessionId: world.session.id,
  userId: world.helperId,
  invitationId: world.invitationId,
});
/** A body that would be accepted, so that only the address can be the reason for a 404. */
const BODIES: Record<string, object | undefined> = {
  'get /members': undefined,
  'patch /members/:userId': { role: 'viewer', version: 1 },
  'delete /members/:userId': undefined,
  'delete /membership': undefined,
  'get /invitations': undefined,
  'post /invitations': { email: 'new@example.test', role: 'viewer' },
  'delete /invitations/:invitationId': undefined,
  'get /': undefined,
  'get /events': undefined,
  'get /events/:eventId': undefined,
  'get /events/:eventId/rooms': undefined,
  'get /events/:eventId/sessions': undefined,
  'post /events': EVENT,
  'patch /events/:eventId': { name: 'Stolen', version: 1 },
  'post /events/:eventId/rooms': { name: 'Room X' },
  'post /events/:eventId/sessions': { title: 'Stolen', ...at('11:00', '12:00') },
  'patch /events/:eventId/sessions/:sessionId': { title: 'Stolen', version: 1 },
};
/** Everything else is inside an organisation, so a new route is checked without being listed. */
const OUTSIDE = new Set([
  'get /health',
  'get /ready',
  'get /me',
  'get /orgs',
  'post /orgs',
  'post /invitations/preview',
  'post /invitations/accept',
]);
const inside = allRoutes.filter(({ method, path }) => !OUTSIDE.has(`${method} ${path}`));

describe('another organisation', () => {
  it('finds the routes to check', () => {
    const found = inside.map(({ method, path }) => `${method} ${path}`);
    expect(found.toSorted()).toEqual(Object.keys(BODIES).toSorted());
  });

  it.each(inside)(
    'is a 404 for $method $path, with any one ID of theirs',
    async ({ method, path }) => {
      const address = `/orgs/:orgId${path === '/' ? '' : path}`;
      const names = [...address.matchAll(/:(\w+)/g)].map(([, name]) => name ?? '');
      const fill = (changes: Record<string, string>) =>
        address.replace(/:(\w+)/g, (_all, name: string) => {
          const id = { ...ids(mine), ...changes }[name];
          if (!id) throw new Error(`Add :${name} to ids()`);
          return id;
        });
      const call = (to: string) => mine.call(method as 'get', to, BODIES[`${method} ${path}`]);

      for (const name of names) {
        const foreign = await call(fill({ [name]: ids(theirs)[name] ?? '' }));
        expect(foreign.status, `${method} ${address} with their ${name}`).toBe(404);
        // Nobody can tell whether it exists: it looks the same as an ID that was never used
        const missing = await call(fill({ [name]: new Types.ObjectId().toString() }));
        const strip = ({ instance: _, ...body }: Record<string, unknown>) => body;
        expect(strip(missing.body as Record<string, unknown>)).toEqual(
          strip(foreign.body as Record<string, unknown>),
        );
      }
      // The same request with our own IDs works, so the 404s above were really about the owner
      expect((await call(fill({}))).status).toBeLessThan(300);
    },
  );

  it('cannot lend its room', async () => {
    const body = { title: 'X', roomId: theirs.room.id, ...at('11:00', '12:00') };
    expect((await mine.call('post', `${mine.base}/sessions`, body)).status).toBe(404);
    const move = { roomId: theirs.room.id, version: 1 };
    const path = `${mine.base}/sessions/${mine.session.id}`;
    expect((await mine.call('patch', path, move)).status).toBe(404);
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
  const become = (role: string) => MembershipModel.updateOne(me(), { $set: { role } });
  /** What everybody may do, whatever their role. */
  const ANYONE = new Set(['delete /membership']);

  it('are let in and out at once', async () => {
    const path = `/orgs/${mine.org.id}`;
    expect((await mine.call('get', path)).body).toEqual(mine.org);
    await MembershipModel.deleteOne(me());
    expect((await mine.call('get', path)).status).toBe(404);
  });

  it('can only do what their role allows', async () => {
    await become('viewer');
    expect((await mine.call('get', mine.base)).status).toBe(200);
    const changes = inside.filter(
      ({ method, path }) => method !== 'get' && !ANYONE.has(`${method} ${path}`),
    );
    for (const { method, path } of changes) {
      const filled = path.replace(/:(\w+)/g, (_all, name: string) => ids(mine)[name] ?? '');
      const address = `/orgs/${mine.org.id}${filled}`;
      const res = await mine.call(method as 'post', address, BODIES[`${method} ${path}`]);
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    await become('organizer');
    expect((await mine.call('post', `${mine.base}/rooms`, { name: 'New' })).status).toBe(201);
  });

  it('must be signed in', async () => {
    const { call } = as(app, '');
    for (const path of ['/me', '/orgs', `/orgs/${mine.org.id}`, mine.base]) {
      expect((await call('get', path)).status).toBe(401);
    }
  });
});
