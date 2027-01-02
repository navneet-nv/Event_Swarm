import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  Article,
  Event,
  OpenQuestion,
  PublicEvent,
  Run,
  RunEvent,
  Visit,
  VoiceTicket,
} from '@elswarm/shared';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createCitations } from '../src/agents/citations.ts';
import { createEmbedder } from '../src/agents/embedder.ts';
import { ModelError } from '../src/agents/model.ts';
import { createRunner, type Runner } from '../src/agents/runner.ts';
import { createHttpServer } from '../src/lib/http-server.ts';
import { createLogger } from '../src/lib/logger.ts';
import { signLink } from '../src/lib/signed-link.ts';
import { ArticlePartModel } from '../src/modules/helpline/helpline.models.ts';
import { createArticleSearch, createEmbedJob } from '../src/modules/helpline/helpline.service.ts';
import { RunModel } from '../src/modules/runs/run.models.ts';
import { createVoiceServer, type VoiceServer } from '../src/voice/voice-server.ts';
import { as, at, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { fakeEars, fakeMouth } from './helpers/fake-voice.ts';
import { testApp, validEnv } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('marks for sources', () => {
  const clean = (text: string, size: number) => {
    const citations = createCitations();
    let out = '';
    for (let from = 0; from < text.length; from += size)
      out += citations.push(text.slice(from, from + size));
    return { text: out + citations.rest(), cited: citations.cited() };
  };
  it.each([1, 2, 3, 5, 100])('go out of the text in pieces of %i letters', (size) => {
    expect(clean('Park behind the gate [[2]]. It is free [[1]][[2]].', size)).toEqual({
      text: 'Park behind the gate. It is free.',
      cited: [2, 1],
    });
    // And nothing else
    const other = 'Rooms [A] and [[B]] and a[3] are open [';
    expect(clean(other, size)).toEqual({ text: other, cited: [] });
  }); // prettier-ignore
});

describe('the helpline', () => {
  useTestDb();
  let world: World;
  let slug: string;
  let runner: Runner | null = null;
  let voice: VoiceServer | null = null;
  let server: Server | null = null;
  const SETUP = { isOn: true, name: 'Robo', greeting: 'Hello!', style: 'cheerful', hasVoice: true };
  beforeEach(async () => {
    world = await makeWorld(testApp(), 'asha');
    await world.make(`${world.base}/sessions`, { title: 'Secret plan', ...at('11:00', '12:00') });
    const published = { status: 'published', about: 'Two days of robots.', version: 1 };
    slug = ((await world.call('patch', world.base, published)).body as Event).slug ?? '';
    await setUp(SETUP);
  });
  afterEach(async () => {
    await voice?.close();
    await runner?.close();
    server?.closeAllConnections();
    server?.close();
    [runner, voice, server] = [null, null, null];
  });
  const setUp = async (body: object) => {
    const res = await world.call('patch', `${world.base}/helpline`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  const teach = (title: string, text: string) =>
    world.make<Article>(`${world.base}/articles`, { title, text });
  const publicPath = (rest = '') => `/api/v1/public/events/${slug}${rest}`;

  /** An API whose model says and does this, and a visitor in front of it. */
  async function visitor(...turns: Parameters<typeof scripted>) {
    const model = scripted(...turns);
    runner = createRunner({ model, logger, dailyTokens: 1000 });
    const app = testApp({}, { runner });
    const visit = async () => {
      const res = await request(app).post(publicPath('/visits'));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return (res.body as Visit).visit;
    };
    const pass = await visit();
    const ask = (
      text: string,
      using: string | null = pass,
      conversationId: string | null = null,
    ) => {
      const call = request(app).post(publicPath('/runs')).send({ text, conversationId });
      return using === null ? call : call.set('x-visit', using);
    };
    const follow = async (run: Run, using = pass) => {
      const res = await request(app)
        .get(publicPath(`/runs/${run.id}/events`))
        .set('x-visit', using);
      const events = [...res.text.matchAll(/^data: (.*)$/gm)].map(
        ([, data]) => JSON.parse(data ?? '') as RunEvent | { type: 'delta'; text: string },
      );
      return { status: res.status, events };
    };
    const answer = async (text: string) => {
      const res = await ask(text);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return (await follow(res.body as Run)).events;
    };
    return { app, model, visit, pass, ask, follow, answer };
  }
  const questions = async () =>
    ((await world.call('get', `${world.base}/open-questions`)).body as { data: OpenQuestion[] })
      .data;

  it('answers from the articles and says from which', async () => {
    await teach('Parking', 'You can park for free behind the main gate.');
    await teach('Food', 'Lunch is in the canteen.');
    const { answer, model } = await visitor(
      [['search_articles', { question: 'Where can I park?' }]],
      'Behind the main gate, for free [[1]]. Invented [[9]].',
    );
    const events = await answer('Where can I park?');
    expect(events.filter(({ type }) => type === 'sources')).toMatchObject([
      { titles: ['Parking'] },
    ]);
    const words = events.flatMap((event) => (event.type === 'delta' ? event.text : []));
    expect(words.join('')).toBe('Behind the main gate, for free. Invented.');
    expect(events.find(({ type }) => type === 'answer')).toMatchObject({ text: 'Behind the main gate, for free. Invented.' }); // prettier-ignore
    const told = JSON.parse(model.requests[1]?.messages.at(-1)?.content ?? '') as object;
    expect(told).toEqual({
      results: [
        { number: 1, title: 'Parking', text: 'You can park for free behind the main gate.' },
      ],
    });
  });

  it('knows what is public and has no tool that could change anything', async () => {
    const all = { text: null, day: null, room: null, person: null };
    const { answer, model } = await visitor([['find_sessions', all]], 'x');
    await answer('What is on?');
    const [first, second] = model.requests;
    expect(first?.tools.map(({ name }) => name)).toEqual([
      'find_sessions',
      'search_articles',
      'ask_a_person',
    ]);
    const system = first?.messages[0]?.content ?? '';
    expect(system).toContain('Opening keynote');
    expect(system).toContain('Two days of robots.');
    expect(system).toContain('"Robo"');
    const everything = JSON.stringify([system, second?.messages]);
    expect(everything).not.toMatch(/Secret plan|@/);
    expect(everything).not.toContain(world.session.id.slice(-6) + '"');
  });

  it('passes on what it does not know, and learns the answer from a person', async () => {
    const ask = [['ask_a_person', { question: 'Is there a nursing room?' }]] as [string, unknown][];
    const first = await visitor(ask, 'I passed it on.');
    await first.answer('Is there a nursing room?');
    await runner?.close();
    const second = await visitor(
      [['ask_a_person', { question: 'is there a NURSING room' }]],
      'Ok.',
    );
    await second.answer('x');
    const [open, ...others] = await questions();
    expect(others).toEqual([]);
    expect(open).toMatchObject({ text: 'Is there a nursing room?', count: 2 });

    const article = { title: 'Nursing room', text: 'Yes, next to the library.' };
    await world.make(`${world.base}/open-questions/${open?.id ?? ''}/answer`, article);
    expect(await questions()).toEqual([]);
    await runner?.close();
    const third = await visitor([['search_articles', { question: 'nursing room?' }]], 'Yes [[1]]');
    const events = await third.answer('Is there a nursing room?');
    expect(events).toContainEqual(expect.objectContaining({ titles: ['Nursing room'] }));
  });

  it('keeps visitors apart', async () => {
    const { app, ask, follow, visit, pass } = await visitor('Hello.');
    const run = (await ask('hi')).body as Run;
    expect((await follow(run)).status).toBe(200);
    const other = await visit();
    expect((await follow(run, other)).status).toBe(404);
    const list = (using: string) => request(app).get(publicPath('/runs')).set('x-visit', using);
    expect((await list(other)).body).toEqual({ data: [], nextCursor: null });
    expect((await list(pass)).body).toMatchObject({ data: [{ id: run.id }] });
    // Nor can somebody take the conversation of another one
    await ask('hi', other, run.conversationId);
    expect((await list(other)).body).toMatchObject({ data: [{ text: 'hi' }] });
    // And organisers do not read along
    const mine = await as(app, 'asha').call('get', `${world.base}/runs`);
    expect(mine.body).toEqual({ data: [], nextCursor: null });
  });

  it('deletes what visitors asked after 30 days, and nothing else', async () => {
    const indexes = await RunModel.collection.indexes();
    const old = indexes.filter(({ expireAfterSeconds }) => expireAfterSeconds !== undefined);
    expect(old).toMatchObject([
      {
        key: { createdAt: 1 },
        expireAfterSeconds: 2_592_000,
        partialFilterExpression: { audience: { $in: ['visitor', 'callee'] } },
      },
    ]);
  });

  it('opens only with a pass for this event that is still good', async () => {
    const { ask } = await visitor('Hello.');
    const secret = validEnv.LINK_SECRET;
    const content = { eventId: world.event.id, visitId: 'a'.repeat(24) };
    const soon = Date.now() + 60_000;
    const passes: Record<string, string | null> = {
      none: null,
      nonsense: 'x.y',
      'too old': signLink(secret, 'visit', content, Date.now() - 1),
      'for another event': signLink(secret, 'visit', { ...content, eventId: 'b'.repeat(24) }, soon),
      'for a talk': signLink(secret, 'voice', content, soon),
    };
    for (const [label, pass] of Object.entries(passes)) {
      expect((await ask('hi', pass)).status, label).toBe(401);
    }
    expect((await ask('hi', signLink(secret, 'visit', content, soon))).status).toBe(201);
  });

  it('is closed when it is off, when the event is not public, and when somebody pressed stop', async () => {
    const { app, ask } = await visitor('Hello.');
    const shown = async () => ((await request(app).get(publicPath())).body as PublicEvent).helpline;
    expect(await shown()).toEqual({ name: 'Robo', greeting: 'Hello!', hasVoice: true });
    await world.call('post', `/orgs/${world.org.id}/actions/stop`);
    const stopped = await ask('hi');
    expect(stopped.body).toMatchObject({
      status: 503,
      detail: 'The helpline is not available at the moment. Please ask somebody at the event.',
    });
    await world.call('post', `/orgs/${world.org.id}/actions/resume`);
    await setUp({ ...SETUP, isOn: false });
    expect(await shown()).toBeNull();
    expect((await ask('hi')).status).toBe(503);
    expect((await request(app).post(publicPath('/visits'))).status).toBe(503);
    await setUp(SETUP);
    const { version } = (await world.call('get', world.base)).body as Event;
    await world.call('patch', world.base, { status: 'draft', version });
    expect((await ask('hi')).status).toBe(404);
  });

  it('has an allowance of its own, so visitors cannot use up that of the organisers', async () => {
    const { app, answer, ask } = await visitor('Hello.');
    for (let n = 0; n < 10; n += 1) await answer('hi');
    expect((await ask('hi')).status).toBe(503);
    const mine = await as(app, 'asha').call('post', `${world.base}/runs`, { text: 'hi' });
    expect(mine.status).toBe(201);
  });

  it('can be talked to, for as long as it is open', async () => {
    const model = scripted('Hello there.');
    runner = createRunner({ model, logger, dailyTokens: 1000 });
    voice = createVoiceServer({
      voice: { ears: fakeEars('hi').ears, mouth: fakeMouth().mouth },
      runner,
      logger,
      secret: validEnv.LINK_SECRET,
      isAllowedOrigin: () => true,
    });
    const app = testApp({}, { runner, voice });
    server = createHttpServer(app);
    voice.attach(server);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const { visit } = (await request(app).post(publicPath('/visits'))).body as Visit;
    const ticket = async () => {
      const res = await request(app).post(publicPath('/voice')).set('x-visit', visit).send({});
      return { status: res.status, path: (res.body as VoiceTicket).path };
    };
    const open = (path: string) => new WebSocket(`ws://127.0.0.1:${port}/api/v1${path}`);
    const first = await ticket();
    const line = open(first.path);
    const heard = new Promise<string>((resolve) => {
      line.on('message', (data: Buffer) => {
        const message = JSON.parse(data.toString()) as { type: string; text?: string };
        if (message.type === 'ready') line.send(JSON.stringify({ type: 'text', text: 'hi' }));
        if (message.type === 'said') resolve(message.text ?? '');
      });
    });
    expect(await heard).toBe('Hello there.');
    expect(model.requests[0]?.messages[0]?.content).toContain('You are the helpline');
    line.close();

    const second = await ticket();
    await setUp({ ...SETUP, hasVoice: false });
    const status = await new Promise((resolve) => {
      const late = open(second.path);
      late.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      late.on('error', () => undefined);
      late.on('open', () => resolve(101));
    });
    expect(status).toBe(403);
    expect((await ticket()).status).toBe(503);
  });

  it('is set up by people who plan the event, whose changes do not overwrite each other', async () => {
    const article = await teach('Parking', 'Old text');
    const path = `${world.base}/articles/${article.id}`;
    const change = (text: string) =>
      world.call('patch', path, { title: 'Parking', text, version: 1 });
    expect((await change('New text')).body).toMatchObject({ text: 'New text', version: 2 });
    expect((await change('Other text')).status).toBe(409);
    const parts = await ArticlePartModel.find({ organizationId: world.org.id });
    expect(parts.map(({ text }) => text)).toEqual(['New text']);
    expect((await world.call('delete', path)).status).toBe(204);
    expect(await ArticlePartModel.countDocuments({ organizationId: world.org.id })).toBe(0);
  });

  describe('the search by meaning', () => {
    const scope = () => ({ organizationId: world.org.id, eventId: world.event.id });
    /** A model that knows only two things: food and everything else. */
    const embed = (texts: string[]) =>
      Promise.resolve(texts.map((text) => (/food|lunch|खाना/i.test(text) ? [1, 0] : [0, 1])));

    it('finds an answer in another language, and goes on with words when the model is away', async () => {
      await teach('Lunch', 'From 12 to 1 in the canteen.');
      await teach('Parking', 'Behind the gate.');
      const search = createArticleSearch(embed, logger);
      const titles = async (question: string, using = search) =>
        (await using(scope(), question, 2)).map(({ title }) => title);
      expect(await titles('खाना कहाँ है?')).toEqual([]);
      await createEmbedJob(embed)(scope());
      expect(await titles('खाना कहाँ है?')).toEqual(['Lunch']);
      const away = createArticleSearch(() => Promise.reject(new ModelError('503')), logger);
      expect(await titles('parking', away)).toEqual(['Parking']);
    });
  });
});

describe('the model for the meaning', () => {
  let server: Server | null = null;
  afterEach(() => server?.close());
  const serve = async (status: number, body: object) => {
    const seen: unknown[] = [];
    server = createServer((req, res) => {
      let text = '';
      req.on('data', (part: Buffer) => (text += part.toString()));
      req.on('end', () => {
        seen.push([req.url, req.headers.authorization, JSON.parse(text)]);
        res.writeHead(status).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const env = { AI_API_KEY: 'k', AI_BASE_URL: `http://127.0.0.1:${port}/v1`, AI_EMBEDDING_MODEL: 'm' };
    return { seen, embed: createEmbedder(env) };
  }; // prettier-ignore

  it('gives the numbers in the order of the texts', async () => {
    const { seen, embed } = await serve(200, {
      data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }],
    }); // prettier-ignore
    expect(await embed?.(['a', 'b'])).toEqual([[1], [2]]);
    expect(seen).toEqual([['/v1/embeddings', 'Bearer k', { model: 'm', input: ['a', 'b'], encoding_format: 'float' }]]); // prettier-ignore
  });

  it('fails clearly, and is not there without a key', async () => {
    await expect((await serve(429, {})).embed?.(['a'])).rejects.toThrow('m answered with 429');
    server?.close();
    await expect((await serve(200, { data: [] })).embed?.(['a'])).rejects.toThrow('left some texts out'); // prettier-ignore
    expect(createEmbedder({ AI_API_KEY: undefined, AI_BASE_URL: 'https://x.test', AI_EMBEDDING_MODEL: 'm' })).toBeNull(); // prettier-ignore
  });
});
