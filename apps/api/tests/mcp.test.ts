import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AccessKey, AuditEntry, CreatedAccessKey, Proposal, Session } from '@elswarm/shared';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessKeyModel } from '../src/modules/access-keys/access-key.model.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { MembershipModel } from '../src/modules/organizations/organization.model.ts';
import { as, join, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let server: Server;
let url: URL;
let world: World;
let client: Client | null = null;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/mcp`);
});
afterEach(async () => {
  await client?.close();
  client = null;
  server.closeAllConnections();
  server.close();
  vi.restoreAllMocks();
});

const keysPath = () => `${world.base}/access-keys`;
const makeKey = (name = 'My app') => world.make<CreatedAccessKey>(keysPath(), { name });

/** The official client, as another AI app uses it. */
async function connect(key: string, mode: 'legacy' | 'modern' = 'modern') {
  client = new Client(
    { name: 'test', version: '1' },
    { versionNegotiation: { mode: mode === 'legacy' ? 'legacy' : { pin: '2026-07-28' } } },
  );
  const headers = { Authorization: `Bearer ${key}` };
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  return client;
}
const textOf = (result: { content?: unknown }) =>
  (result.content as { type: string; text: string }[])[0]?.text ?? '';
const call = async (using: Client, name: string, input: Record<string, unknown>) => {
  const result = await using.callTool({ name, arguments: input });
  return { isError: result.isError === true, text: textOf(result) };
};
const ALL = { text: null, day: null, room: null, person: null };
const late = (session: Session) => ({
  changes: [
    { session: session.id.slice(-6), shiftMinutes: 30, day: null, start: null, end: null, room: null, status: null, title: null },
  ],
  reason: 'The speaker is late',
}); // prettier-ignore
/** A request without any client, to see the status. */
const ask = (headers: Record<string, string>) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });

describe('another AI app', () => {
  it.each(['modern', 'legacy'] as const)('of the %s kind reads and prepares, and cannot approve', async (mode) => {
    const { key } = await makeKey();
    const using = await connect(key, mode);
    const { tools } = await using.listTools();
    expect(tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint])).toEqual([
      ['find_sessions', true],
      ['find_free_rooms', true],
      ['find_clashes', true],
      ['find_problems', true],
      ['find_ways', true],
      ['propose_schedule_changes', false],
      ['propose_way', false],
      ['propose_new_session', false],
      ['propose_message', false],
      ['propose_calls', false],
    ]);
    const found = await call(using, 'find_sessions', { ...ALL, text: 'keynote' });
    expect(JSON.parse(found.text)).toMatchObject({ count: 1, sessions: [{ start: '09:00', room: 'Hall A' }] });

    const prepared = await call(using, 'propose_schedule_changes', late(world.session));
    expect(JSON.parse(prepared.text)).toMatchObject({
      approveHere: `http://localhost:5273/app/orgs/${world.org.id}/proposals`,
      result: { status: 'waiting for approval, nothing has changed yet' },
    });
    const list = await world.call('get', `/orgs/${world.org.id}/proposals`);
    expect((list.body as { data: Proposal[] }).data[0]).toMatchObject({
      status: 'pending',
      history: [{ by: { name: 'My app', kind: 'agent' } }],
    });
    const session = await world.call('get', `${world.base}/sessions/${world.session.id}`);
    expect(session.body).toEqual(world.session);
  }); // prettier-ignore

  it('is told what was wrong, but nothing about our insides', async () => {
    const using = await connect((await makeKey()).key);
    const wrong = { ...late(world.session), changes: [{ ...late(world.session).changes[0], session: 'nope12' }] }; // prettier-ignore
    expect(await call(using, 'propose_schedule_changes', wrong)).toMatchObject({
      isError: true,
      text: 'There is no session with the id nope12. Use find_sessions to get the right one.',
    });
    vi.spyOn(EventModel, 'findOne').mockImplementation(() => {
      throw new Error('no connection to mongodb://user:secret@host');
    });
    expect(await call(using, 'find_clashes', {})).toEqual({
      isError: true,
      text: 'Something went wrong on our side.',
    });
  });

  it('leaves its calls in the audit log', async () => {
    const created = await makeKey('Desk helper');
    await call(await connect(created.key), 'find_clashes', {});
    const res = await world.call('get', `/orgs/${world.org.id}/audit?subjectId=${created.id}`);
    expect((res.body as { data: AuditEntry[] }).data).toMatchObject([
      {
        action: 'mcp.tool-used',
        by: { name: 'Desk helper', kind: 'agent' },
        details: { tool: 'find_clashes', for: world.userId },
      },
      { action: 'access-key.created', by: { name: 'Test asha' } },
    ]);
  });

  it('stops with the stop switch', async () => {
    const using = await connect((await makeKey()).key);
    await world.call('post', `/orgs/${world.org.id}/actions/stop`);
    expect(await call(using, 'find_clashes', {})).toMatchObject({
      isError: true,
      text: 'Actions are stopped. An owner or admin can start them again.',
    });
  });
});

describe('an access key', () => {
  it('is shown once, and only its hash is kept', async () => {
    const { key, ...rest } = await makeKey();
    expect(key).toMatch(/^els_[0-9a-f]{24}_[\w-]{43}$/);
    expect((await world.call('get', keysPath())).body).toEqual({ data: [rest] });
    const saved = await AccessKeyModel.findOne({ organizationId: world.org.id });
    expect(JSON.stringify(saved)).not.toContain(key.slice(-43));
    await call(await connect(key), 'find_clashes', {});
    const { data } = (await world.call('get', keysPath())).body as { data: AccessKey[] };
    expect(data[0]?.lastUsedAt).not.toBeNull();
  });

  it('opens nothing after it was taken back, has run out, or its person has left', async () => {
    const status = async (key: string) => (await ask({ Authorization: `Bearer ${key}` })).status;
    const [first, second, third] = [await makeKey('1'), await makeKey('2'), await makeKey('3')];
    expect(await status(first.key)).toBe(200);
    expect((await world.call('delete', `${keysPath()}/${first.id}`)).status).toBe(204);
    expect(await status(first.key)).toBe(401);
    await AccessKeyModel.collection.updateOne({ name: '2' }, { $set: { expiresAt: new Date() } });
    expect(await status(second.key)).toBe(401);
    const me = { organizationId: world.org.id, userId: world.userId };
    await MembershipModel.updateOne(me, { role: 'viewer' });
    expect(await status(third.key)).toBe(403);
    await MembershipModel.deleteOne(me);
    expect(await status(third.key)).toBe(401);
  });

  it('is needed, and a sign-in does not replace it', async () => {
    const wrong = [{}, { Authorization: 'Bearer nonsense' }, { 'x-test-user': 'asha' }];
    for (const headers of wrong) {
      const res = await ask(headers);
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toContain('Bearer');
    }
    const { key } = await makeKey();
    const changed = `${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`;
    expect((await ask({ Authorization: `Bearer ${changed}` })).status).toBe(401);
  });

  it('is not accepted from a foreign web page', async () => {
    const { key } = await makeKey();
    const Authorization = `Bearer ${key}`;
    expect((await ask({ Authorization, Origin: 'https://evil.example' })).status).toBe(403);
    expect((await ask({ Authorization, Origin: 'http://localhost:5273' })).status).toBe(200);
  });

  it('belongs to one person, and there are at most ten', async () => {
    await join(app, world, 'ben', 'owner');
    const mine = await makeKey();
    const ben = as(app, 'ben');
    expect((await ben.call('get', keysPath())).body).toEqual({ data: [] });
    expect((await ben.call('delete', `${keysPath()}/${mine.id}`)).status).toBe(404);
    for (let n = 2; n <= 10; n += 1) await makeKey(String(n));
    expect((await world.call('post', keysPath(), { name: '11' })).status).toBe(409);
  });
});
