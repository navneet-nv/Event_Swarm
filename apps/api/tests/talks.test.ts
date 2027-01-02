import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HelplinePhone, Run, Talk, TalkNumbers } from '@elswarm/shared';
import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRunner, type Runner } from '../src/agents/runner.ts';
import { createHttpServer } from '../src/lib/http-server.ts';
import { createLogger } from '../src/lib/logger.ts';
import { RunModel } from '../src/modules/runs/run.models.ts';
import { createVoiceServer, type VoiceServer } from '../src/voice/voice-server.ts';
import { as, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { fakeEars, fakeMouth } from './helpers/fake-voice.ts';
import { startStandInPhone } from './helpers/stand-in-phone.ts';
import { testApp, validEnv } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
let world: World;
let slug: string;
const helpline = { isOn: true, name: 'Robo', greeting: 'Hello from Demo Fest!', style: '', hasVoice: true }; // prettier-ignore
const save = (changes: object = {}) =>
  world.call('patch', `${world.base}/helpline`, { ...helpline, ...changes });
beforeEach(async () => {
  world = await makeWorld(testApp(), 'asha');
  const { version } = (await world.call('get', world.base)).body as { version: number };
  const res = await world.call('patch', world.base, { version, status: 'published' });
  ({ slug } = res.body as { slug: string });
  await save();
});

describe('a visitor who calls the helpline', () => {
  let server: Server | null = null;
  let voice: VoiceServer | null = null;
  let runner: Runner | null = null;
  let standIn: Awaited<ReturnType<typeof startStandInPhone>> | null = null;
  afterEach(async () => {
    standIn?.close();
    await voice?.close();
    await runner?.close();
    server?.closeAllConnections();
    server?.close();
    [standIn, voice, runner, server] = [null, null, null, null];
  });
  /** A server that can be reached, with the address of itself in its links. */
  async function setUp(...model: Parameters<typeof scripted>) {
    const phone = (standIn = await startStandInPhone());
    const mouth = fakeMouth();
    const answers = (runner = createRunner({ model: scripted(...model), logger, dailyTokens: 10_000 })); // prettier-ignore
    const talks = (voice = createVoiceServer({
      voice: { ears: fakeEars('When is the keynote?').ears, mouth: mouth.mouth },
      runner: answers,
      logger,
      secret: validEnv.LINK_SECRET,
      // No browser is part of this
      isAllowedOrigin: () => false,
      times: { endMs: 200, greetingMs: 50 },
    }));
    let app: Express | null = null;
    const http = (server = createHttpServer((req, res) => void app?.(req, res)));
    talks.attach(http);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const { port } = http.address() as AddressInfo;
    // The organisers bring a number of their own, so this server needs no account
    app = testApp({ API_ORIGIN: `http://127.0.0.1:${port}` }, { runner: answers, voice: talks, phone: null }); // prettier-ignore
    const { call } = as(app, 'asha');
    const found = await call('get', `${world.base}/helpline/phone`);
    const { address } = found.body as HelplinePhone;
    return { app, phone, mouth, call, address: address ?? '' };
  }

  it('hears who is speaking and gets an answer, without an account on our side', async () => {
    const { phone, mouth, call, address } = await setUp('It begins at nine in Hall A.');
    const { caller, twiml } = await phone.callIn(address);
    expect(twiml).toMatch(/^<Response><Connect><Stream url="ws:\/\/[^"]+"\/><\/Connect><\/Response>$/);
    await vi.waitFor(() => expect(mouth.spoken.join(' ')).toContain('I am an AI'), 5000);
    expect(mouth.spoken[0]).toBe('Hello from Demo Fest!');
    await vi.waitFor(() => expect(caller.heardMs).toBeGreaterThan(500), 5000);
    caller.speak(600);
    await vi.waitFor(() => expect(mouth.spoken).toContain('It begins at nine in Hall A.'), 5000);
    caller.hangUp();

    const [run] = await RunModel.find({ organizationId: world.org.id }).lean();
    expect(run).toMatchObject({ audience: 'visitor', channel: 'voice', text: 'When is the keynote?' }); // prettier-ignore
    // The number of the caller is nowhere
    expect(JSON.stringify(run)).not.toContain('98765');
    await vi.waitFor(async () => {
      const { data } = (await call('get', `${world.base}/talks`)).body as { data: Talk[] };
      expect(data).toMatchObject([{ channel: 'voice', questions: 1, unanswered: 0 }]);
    });
    const numbers = (await call('get', `${world.base}/talk-numbers`)).body as TalkNumbers;
    expect(numbers).toMatchObject({ talks: 1, questions: 1, spoken: 1 });
    expect(numbers.typicalFirstMs).toBeGreaterThan(0);
  }, 20_000); // prettier-ignore

  it('hears that it is closed when it is, and no line is opened', async () => {
    const { phone, address } = await setUp('Fine.');
    await save({ isOn: false });
    const closed = await phone.callIn(address);
    expect(closed.twiml).toContain('<Say>This helpline is closed at the moment.');
    await save({ hasVoice: false });
    expect((await phone.callIn(address)).twiml).toContain('closed');
    expect((await phone.callIn(`${address}x`)).status).toBe(403);
    expect(phone.problems).toEqual([]);
  });

  it('cannot use the address of a line for anything else, or too late', async () => {
    const { phone, address, app } = await setUp('Fine.');
    const token = address.split('/').at(-1) ?? '';
    const open = (path: string) =>
      new Promise<number>((resolve) => {
        const socket = new WebSocket(`${address.replace(/^http/, 'ws').replace(/phone\/.*/, '')}${path}`); // prettier-ignore
        socket.on('open', () => resolve(101));
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        socket.on('error', () => undefined);
      });
    expect(await open(`phone/line/${token}`)).toBe(403);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 3 * 60_000 });
    const old = (await request(app).post(`/api/v1/phone/incoming/${token}`)).text;
    vi.useRealTimers();
    const line = /phone\/line\/([^"]+)/.exec(old)?.[1] ?? '';
    expect(await open(`phone/line/${line}`)).toBe(403);
    expect(phone.problems).toEqual([]);
  });

  it('has no address without a voice', async () => {
    const without = createVoiceServer({ voice: null, runner: createRunner({ model: null, logger, dailyTokens: 1 }), logger, secret: validEnv.LINK_SECRET, isAllowedOrigin: () => true }); // prettier-ignore
    const app = testApp({}, { voice: without });
    const res = await as(app, 'asha').call('get', `${world.base}/helpline/phone`);
    expect(res.body).toEqual({ address: null });
  });
});

describe('looking at talks', () => {
  type Turn = { text: string; at: string; firstMs?: number; tools?: string[]; status?: string; channel?: 'text' | 'voice'; audience?: string }; // prettier-ignore
  async function makeTalk(turns: Turn[], scope = world) {
    const conversationId = new Types.ObjectId();
    await RunModel.collection.insertMany(
      turns.map(({ text, at, firstMs, tools = [], status = 'done', channel = 'text', audience = 'visitor' }) => ({
        organizationId: new Types.ObjectId(scope.org.id),
        eventId: new Types.ObjectId(scope.event.id),
        conversationId, by: new Types.ObjectId(), audience, channel, text, status, answer: 'x', firstMs: firstMs ?? null,
        events: [
          ...tools.map((tool, n) => ({ type: 'tool.started', tool, label: 'Looks', n: n + 1, at: new Date(at) })),
          { type: 'finished', status, problem: null, n: 9, at: new Date(at) },
        ],
        promptVersion: 'x', model: 'x', touchedAt: new Date(at), createdAt: new Date(at),
      })),
    );
    return conversationId.toString();
  } // prettier-ignore
  const list = async (query = '') =>
    (await world.call('get', `${world.base}/talks${query}`)).body as { data: Talk[]; nextCursor: string | null }; // prettier-ignore

  it('shows each conversation once, newest first, page by page', async () => {
    const first = await makeTalk([
      { text: 'Where can I park?', at: '2027-01-01T10:00:00Z', tools: ['search_articles'] },
      { text: 'Is there a lift?', at: '2027-01-01T10:01:00Z', tools: ['search_articles', 'ask_a_person'] }, // prettier-ignore
    ]);
    const second = await makeTalk([
      { text: 'Food?', at: '2027-01-01T11:00:00Z', channel: 'voice' },
    ]);
    const third = await makeTalk([{ text: 'Same moment', at: '2027-01-01T11:00:00Z' }]);
    await makeTalk([{ text: 'Move the keynote', at: '2027-01-01T12:00:00Z', audience: 'organizer' }]); // prettier-ignore
    await makeTalk([{ text: 'Yes', at: '2027-01-01T12:00:00Z', audience: 'callee' }]);
    const other = await makeWorld(testApp(), 'eve');
    await makeTalk([{ text: 'Secret', at: '2027-01-01T12:00:00Z' }], other);

    const all: Talk[] = [];
    let cursor: string | null = null;
    do {
      const page = await list(`?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      all.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    expect(all.map(({ id }) => id)).toEqual([third, second, first]);
    expect(all[2]).toEqual({
      id: first,
      channel: 'text',
      firstQuestion: 'Where can I park?',
      questions: 2,
      unanswered: 1,
      startedAt: '2027-01-01T10:00:00.000Z',
    });
    const talk = (await world.call('get', `${world.base}/talks/${first}`)).body as { data: Run[] };
    expect(talk.data.map(({ text }) => text)).toEqual(['Where can I park?', 'Is there a lift?']);
  });

  it('only those of visitors can be opened', async () => {
    const mine = await makeTalk([{ text: 'Move it', at: '2027-01-01T12:00:00Z', audience: 'organizer' }]); // prettier-ignore
    expect((await world.call('get', `${world.base}/talks/${mine}`)).status).toBe(404);
  });

  it('counts what matters', async () => {
    expect((await world.call('get', `${world.base}/talk-numbers`)).body).toEqual({
      talks: 0, questions: 0, spoken: 0, unanswered: 0, failed: 0, typicalFirstMs: null, slowFirstMs: null,
    }); // prettier-ignore
    const at = '2027-01-01T10:00:00Z';
    await makeTalk(
      Array.from({ length: 19 }, (_, n) => ({ text: 'a', at, firstMs: (n + 1) * 100 })),
    );
    await makeTalk([
      { text: 'b', at, channel: 'voice', firstMs: 9000 },
      { text: 'c', at, channel: 'voice', status: 'failed' },
      { text: 'd', at, tools: ['ask_a_person'] },
    ]);
    expect((await world.call('get', `${world.base}/talk-numbers`)).body).toEqual({
      talks: 2, questions: 22, spoken: 2, unanswered: 1, failed: 1, typicalFirstMs: 1000, slowFirstMs: 1900,
    }); // prettier-ignore
  });

  it('notes how long somebody waited for the first word', async () => {
    const runner = createRunner({ model: scripted('At nine.'), logger, dailyTokens: 10_000 });
    const app = testApp({}, { runner });
    const visit = await request(app).post(`/api/v1/public/events/${slug}/visits`);
    const { visit: pass } = visit.body as { visit: string };
    const res = await request(app).post(`/api/v1/public/events/${slug}/runs`).set('x-visit', pass).send({ text: 'When?' }); // prettier-ignore
    expect(res.body).toMatchObject({ firstMs: null });
    await request(app).get(`/api/v1/public/events/${slug}/runs/${(res.body as Run).id}/events`).set('x-visit', pass); // prettier-ignore
    await vi.waitFor(async () => {
      const [run] = await RunModel.find({ organizationId: world.org.id }).lean();
      expect(run?.firstMs).toEqual(expect.any(Number));
    });
    await runner.close();
  });
});
