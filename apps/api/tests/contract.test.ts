import type { CreatedFile, Event, Run, Visit } from '@elswarm/shared';
import { readFile } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { routesOf, userEndpoints } from '../src/lib/endpoint.ts';
import { createLogger } from '../src/lib/logger.ts';
import { breakingChanges, describeApi } from '../src/lib/openapi.ts';
import { FileModel } from '../src/modules/files/file.model.ts';
import { createErrorHandler } from '../src/middleware/error-handler.ts';
import {
  addressOf,
  bodiesFor,
  connections,
  makeProposal,
  makeWorld,
  type World,
} from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
const contract = describeApi(routesOf(app));

it('contracts/openapi.json is up to date', async () => {
  const saved = await readFile(new URL('../../../contracts/openapi.json', import.meta.url), 'utf8');
  expect(JSON.parse(saved), 'run: pnpm --filter api contract').toEqual(contract);
});

it('every route of the API is in the contract', () => {
  type Layer = { route?: { path: string }; handle: { stack?: Layer[] } };
  const all = (stack: Layer[]): string[] =>
    stack.flatMap(({ route, handle }) => (route ? [route.path] : all(handle.stack ?? [])));
  const paths = all((app as unknown as { router: { stack: Layer[] } }).router.stack);
  // For the host, for links with their own permission, for other AI apps and for the email service
  const others = [
    ...['/health', '/ready', '/uploads/:token', '/downloads/:token', '/mcp'],
    ...['/webhooks/resend', '/unsubscribe/:token', '/phone/status/:token'],
    '/webhooks/razorpay',
    '/phone/incoming/:token',
    '/calendar/:file',
  ];
  expect(paths.filter((path) => others.includes(path))).toHaveLength(others.length);
  expect(routesOf(app)).toHaveLength(paths.length - others.length);
});

describe('a breaking change', () => {
  const api = (body: object, answer: object, parameters: object[] = []) => ({
    paths: {
      '/x': {
        post: {
          parameters,
          requestBody: { content: { 'application/json': { schema: body } } },
          responses: { 200: { content: { 'application/json': { schema: answer } } } },
        },
      },
    },
  });
  const text = { type: 'string' };
  const body = {
    type: 'object',
    properties: { a: text, kind: { enum: ['x', 'y'] } },
    required: ['a'],
  };
  const answer = {
    type: 'object',
    properties: { rows: { type: 'array', items: { type: 'object', properties: { id: text } } } },
  };
  const before = api(body, answer);

  it.each([
    ['a route that is gone', { paths: {} }, 'POST /x is gone'],
    [
      'a field that is gone',
      api(body, {
        type: 'object',
        properties: { rows: { type: 'array', items: { type: 'object', properties: {} } } },
      }),
      'answer.rows.id is gone',
    ],
    [
      'another type',
      api({ ...body, properties: { ...body.properties, a: { type: 'number' } } }, answer),
      'request.a was string and is number',
    ],
    [
      'a new duty',
      api({ ...body, properties: { ...body.properties, b: text }, required: ['a', 'b'] }, answer),
      'request.b is needed now',
    ],
    [
      'a value that is refused',
      api({ ...body, properties: { a: text, kind: { enum: ['x'] } } }, answer),
      'refuses y',
    ],
    ['a new parameter', api(body, answer, [{ name: 'q', required: true }]), 'needs q now'],
  ])('is %s', (_label, after, problem) => {
    expect(breakingChanges(before, after).join()).toContain(problem);
  });

  it('is not something new that nobody has to use', () => {
    const more = api(
      { ...body, properties: { ...body.properties, b: text } },
      { type: 'object', properties: { ...answer.properties, total: { type: 'number' } } },
    );
    expect(breakingChanges(before, more)).toEqual([]);
    expect(breakingChanges(contract, contract)).toEqual([]);
  });
});

describe('junk', () => {
  let world: World;
  beforeAll(async () => {
    world = await makeWorld(app, 'asha');
  });

  const VALUES: unknown[] = [
    null, true, -1, 0, 1.5, 1e308, '', ' ', 'text', '\u0000', '💥'.repeat(300), 'x'.repeat(5000), '2027-02-30T25:61:00Z',
    '2027-03-01T09:00:00+05:30', '9999-12-31T23:59:59Z', '-000001-01-01T00:00:00Z', 'f'.repeat(24), [], [null], [[]], {},
    { $gt: '' }, { $ne: null }, { toString: 1 }, { constructor: {} }, ['a', { $where: '1' }],
  ]; // prettier-ignore

  /** A request that would work, with one thing in it replaced by junk. Then it gets past the door. */
  function* spoiled(good: Record<string, unknown>) {
    for (const name of [...Object.keys(good), 'unknown']) {
      for (const junk of VALUES) yield { ...good, [name]: junk };
    }
  }

  it('never causes a server error, on any route', async () => {
    await world.call('patch', world.base, { status: 'published', version: 1 });
    const { slug } = (await world.call('get', world.base)).body as Event;
    const helpline = { isOn: true, name: 'Robo', greeting: 'Hello!', style: '', hasVoice: true };
    await world.call('patch', `${world.base}/helpline`, helpline);
    const passes = await request(app).post(`/api/v1/public/events/${slug ?? ''}/visits`);
    const { visit } = passes.body as Visit;
    const proposal = await makeProposal(world);
    const { file } = await world.make<CreatedFile>(`/orgs/${world.org.id}/files`, {
      name: 'guests.csv',
      size: 3,
    });
    await FileModel.updateOne(
      { organizationId: world.org.id, _id: file.id },
      { status: 'ready', storageKey: 'nowhere' },
    );
    const run = await world.make<Run>(`${world.base}/runs`, { text: 'What is on?' });
    const good = bodiesFor(world, proposal, file);
    const ids: Record<string, string> = {
      orgId: world.org.id,
      eventId: world.event.id,
      sessionId: world.session.id,
      roomId: world.room.id,
      personId: world.speaker.id,
      proposalId: proposal.id,
      fileId: file.id,
      runId: run.id,
      slug: slug ?? '',
      number: '1',
    };
    const session = good['post /events/:eventId/sessions'];
    const bodies: Record<string, object> = {
      ...good,
      'post /events/:eventId/sessions': { ...session, roomId: null, people: [], audience: '' },
      'post /public/events/:slug/runs': { text: 'What is on?', conversationId: null },
      'post /public/events/:slug/voice': { conversationId: null, language: 'multi' },
      'post /people': { name: 'A', email: null, phone: null },
    };
    const seen = new Set<number>();
    const server = addressOf(app);
    for (const { method, path, spec } of routesOf(app)) {
      // Deleting would leave nothing for the routes after it
      if (method === 'delete') continue;
      const name = `${method} ${path.replace('/orgs/:orgId', '')}`;
      const address = `/api/v1${path.replace(/:(\w+)/g, (_all, id: string) => ids[id] ?? 'f'.repeat(24))}`;
      const valid = spec.query ? { limit: '2' } : (bodies[name] ?? {});
      const withAll = spec.query ? { ...valid, cursor: '', q: '' } : valid;
      for (const input of spec.query || spec.body
        ? spoiled(withAll as Record<string, unknown>)
        : [{}]) {
        const call = request(server)
          [method](address)
          .agent(connections)
          .set('x-test-user', 'asha')
          .set('x-visit', visit);
        const { cursor, ...query } = input as Record<string, string>;
        const res = await (method === 'get'
          ? call.query(cursor === '' ? query : { ...query, cursor })
          : call.type('json').send(JSON.stringify(input)));
        seen.add(res.status);
        expect(res.status, `${name} ${JSON.stringify(input)} ${res.text}`).toBeLessThan(500);
      }
    }
    // It got as far as the rules behind the door, not only to the door
    expect([...seen].toSorted()).toEqual(expect.arrayContaining([200, 201, 400, 404, 409]));
  }, 60_000);
});

it('an answer with a field that the contract does not promise is stopped', async () => {
  const api = express();
  const noKeys = () => (_req: unknown, _res: unknown, next: () => void) => next();
  api.use((req, _res, next) => {
    req.user = { id: 'a', clerkUserId: 'a' };
    next();
  });
  const route = userEndpoints({ router: api, idempotency: noKeys });
  const response = z.strictObject({ name: z.string() });
  const person = { name: 'Asha', phone: '+91 98765 43210' };
  route.get('/leak', { summary: 'x', response }, () => Promise.resolve(person));
  route.get('/fine', { summary: 'x', response }, () => Promise.resolve({ name: 'Asha' }));
  const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  api.use(createErrorHandler(logger));
  expect((await request(api).get('/fine')).body).toEqual({ name: 'Asha' });
  const res = await request(api).get('/leak');
  expect(res.status).toBe(500);
  expect(res.text).not.toContain('98765');
});
