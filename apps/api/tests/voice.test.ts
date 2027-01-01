import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Run, VoiceIn, VoiceOut, VoiceTicket } from '@elswarm/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRunner, type Runner } from '../src/agents/runner.ts';
import { createHttpServer } from '../src/lib/http-server.ts';
import { createLogger } from '../src/lib/logger.ts';
import { MembershipModel } from '../src/modules/organizations/organization.model.ts';
import { createAligner, createResampler, durationMs, loudness } from '../src/voice/pcm.ts';
import { createSentences } from '../src/voice/sentences.ts';
import type { VoiceTimes } from '../src/voice/session.ts';
import { createVad } from '../src/voice/vad.ts';
import { createVoiceServer, type VoiceServer } from '../src/voice/voice-server.ts';
import { as, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { fakeEars, fakeMouth, sound } from './helpers/fake-voice.ts';
import { testApp, validEnv } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const RATE = 24_000;
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('sound', () => {
  it.each([16_000, 24_000, 48_000])('stays the same sound at %i samples per second', (to) => {
    const whole = sound(500, RATE);
    const resample = createResampler(RATE, to);
    const pieces: Buffer[] = [];
    // Cut in places that do not fit, as it comes from a microphone
    for (let at = 0; at < whole.length; at += 1234)
      pieces.push(resample(whole.subarray(at, at + 1234)));
    const out = Buffer.concat(pieces);
    expect(durationMs(out, to)).toBeCloseTo(500, -1);
    expect(loudness(out)).toBeCloseTo(loudness(whole), 2);
    // The same tone: it crosses zero as often
    const crossings = (pcm: Buffer) => {
      let count = 0;
      for (let at = 2; at < pcm.length; at += 2) {
        if (pcm.readInt16LE(at) >= 0 !== pcm.readInt16LE(at - 2) >= 0) count += 1;
      }
      return count;
    };
    expect(Math.abs(crossings(out) - crossings(whole))).toBeLessThanOrEqual(2);
  });

  it('is put together again when a network cuts a sample in half', () => {
    const whole = sound(20, RATE);
    const align = createAligner();
    const pieces = [1, 4, 8, 101].map((to, n, all) => align(whole.subarray(all[n - 1] ?? 0, to)));
    pieces.push(align(whole.subarray(101)));
    expect(pieces.every(({ length }) => length % 2 === 0)).toBe(true);
    expect(Buffer.concat(pieces).equals(whole)).toBe(true);
  });
});

describe('speech detection', () => {
  const noise = (ms: number, level: number) => {
    const pcm = sound(ms, RATE);
    for (let at = 0; at < pcm.length; at += 2)
      pcm.writeInt16LE(Math.round(pcm.readInt16LE(at) * level), at);
    return pcm;
  };
  /** Sends sound in steps of 20 ms and tells what was noticed, and when. */
  const listen = (...parts: [ms: number, level: number][]) => {
    const vad = createVad({ sampleRate: RATE });
    const found: string[] = [];
    let now = 0;
    for (const [ms, level] of parts) {
      for (let at = 0; at < ms; at += 20) {
        now += 20;
        const change = vad.push(noise(20, level));
        if (change) found.push(`${change} ${now}`);
      }
    }
    return found;
  };

  it('notices when somebody begins and stops, but not a cough or a pause for breath', () => {
    expect(listen([500, 0], [1000, 1], [1000, 0])).toEqual(['start 620', 'end 2160']);
    expect(listen([500, 0], [80, 1], [1000, 0])).toEqual([]);
    expect(listen([200, 0], [600, 1], [400, 0], [600, 1], [800, 0])).toEqual([
      'start 320',
      'end 2460',
    ]);
  });

  it('gets used to a loud room', () => {
    expect(listen([5000, 0.15], [1000, 1], [1000, 0.15])).toEqual(['start 5120', 'end 6660']);
  }); // prettier-ignore
});

describe('cutting an answer into sentences', () => {
  const cut = (text: string, size = 3) => {
    const sentences = createSentences();
    const pieces: string[] = [];
    for (let at = 0; at < text.length; at += size)
      pieces.push(...sentences.push(text.slice(at, at + size)));
    return [...pieces, sentences.rest()].filter(Boolean);
  };
  it.each([
    ['Sure, one moment. I prepared the change for you, please look at it. Anything else?', ['Sure, one moment.', 'I prepared the change for you, please look at it.', 'Anything else?']],
    ['Dr. Patel speaks at 9.30 in Hall A. After that there is a break.', ['Dr. Patel speaks at 9.30 in Hall A.', 'After that there is a break.']],
    ['ठीक है, मैंने बदलाव तैयार किया। कृपया इसे देख लीजिए।', ['ठीक है, मैंने बदलाव तैयार किया।', 'कृपया इसे देख लीजिए।']],
    ['Yes.', ['Yes.']],
  ])('%s', (text, expected) => {
    expect(cut(text)).toEqual(expected);
    expect(cut(text, 1000).join(' ')).toBe(text);
  }); // prettier-ignore

  it('does not wait for ever for an end', () => {
    const text = `${'word '.repeat(60)}, and ${'more '.repeat(60)}`;
    const pieces = cut(text);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.every(({ length }) => length <= 220)).toBe(true);
    expect(pieces.join(' ').replaceAll(/\s+/g, ' ')).toBe(text.replaceAll(/\s+/g, ' ').trim());
  });
});

describe('a talk', () => {
  useTestDb();
  let server: Server | null = null;
  let voiceServer: VoiceServer | null = null;
  let world: World;
  let socket: WebSocket | null = null;
  beforeEach(async () => {
    world = await makeWorld(testApp(), 'asha');
  });
  afterEach(async () => {
    socket?.terminate();
    await voiceServer?.close();
    server?.closeAllConnections();
    server?.close();
    [server, voiceServer, socket] = [null, null, null];
  });

  type Setup = {
    model?: Parameters<typeof scripted>;
    heard?: string[];
    mouth?: ReturnType<typeof fakeMouth>;
    times?: VoiceTimes;
  };
  async function setUp({
    model = ['Fine.'],
    heard = ['Hello'],
    mouth = fakeMouth(),
    times = {},
  }: Setup = {}) {
    const ears = fakeEars(...heard);
    const scriptedModel = scripted(...model);
    const real = createRunner({ model: scriptedModel, logger, dailyTokens: 10_000 });
    const runner: Runner = {
      ...real,
      // A slow database: the next question has to wait for it
      async setHeard(run, text) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        await real.setHeard(run, text);
      },
    };
    voiceServer = createVoiceServer({
      voice: { ears: ears.ears, mouth: mouth.mouth },
      runner,
      logger,
      secret: validEnv.LINK_SECRET,
      isAllowedOrigin: (origin) => origin === 'http://localhost:5273',
      times: { endMs: 200, ...times },
    });
    const app = testApp({}, { runner, voice: voiceServer });
    server = createHttpServer(app);
    voiceServer.attach(server);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const ticket = async (conversationId: string | null = null) => {
      const path = `${world.base}/voice`;
      const res = await as(app, 'asha').call('post', path, { conversationId });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as VoiceTicket;
    };
    const connect = (path: string, origin = 'http://localhost:5273') =>
      new WebSocket(`ws://127.0.0.1:${port}/api/v1${path}`, { headers: { origin } });
    return { app, ears, mouth, model: scriptedModel, ticket, connect };
  }

  /** The browser's side: collects what comes and plays what it is told to play. */
  async function talk(setup: Setup = {}, options: { plays?: boolean } = {}) {
    const parts = await setUp(setup);
    const { path } = await parts.ticket();
    const line = parts.connect(path);
    socket = line;
    const got: VoiceOut[] = [];
    const say = (message: VoiceIn) => line.send(JSON.stringify(message));
    const played = new Map<number, number>();
    line.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as VoiceOut;
      got.push(message);
      if (message.type !== 'audio' || options.plays === false) return;
      const ms =
        (played.get(message.turn) ?? 0) + durationMs(Buffer.from(message.data, 'base64'), RATE);
      played.set(message.turn, ms);
      say({ type: 'played', turn: message.turn, ms });
    });
    const types = () =>
      got.map((message) => (message.type === 'state' ? message.state : message.type));
    const wait = (type: string, count = 1) =>
      vi.waitFor(
        () =>
          expect(
            types().filter((found) => found === type).length,
            types().join(' '),
          ).toBeGreaterThanOrEqual(count),
        { timeout: 5000, interval: 5 },
      );
    /** Speaks for a while and then is silent, in real pieces of 50 ms. */
    const speak = (ms: number, silentMs = 400) => {
      for (let at = 0; at < ms; at += 50)
        say({ type: 'audio', data: sound(50, RATE).toString('base64') });
      for (let at = 0; at < silentMs; at += 50) say({ type: 'audio', data: sound(50, RATE, false).toString('base64') }); // prettier-ignore
    };
    await wait('ready');
    const of = <Type extends VoiceOut['type']>(type: Type) =>
      got.filter((message): message is Extract<VoiceOut, { type: Type }> => message.type === type);
    return { ...parts, line, got, types, of, say, speak, wait };
  }
  const runs = async (app: ReturnType<typeof testApp>) =>
    ((await as(app, 'asha').call('get', `${world.base}/runs`)).body as { data: Run[] }).data;

  it('hears, answers with a voice, and listens again when the last sound was played', async () => {
    const { speak, wait, types, of, app, ears, mouth } = await talk({
      heard: ['When is the keynote?'],
      model: ['It begins at nine. The room is Hall A, on the first floor of the building.'],
    });
    speak(600);
    await wait('listening', 3);
    expect(types().filter((type) => type !== 'audio')).toEqual([
      'ready',
      'listening',
      'listening',
      'thinking',
      'heard',
      'heard',
      'thinking',
      'run',
      'said',
      'speaking',
      'latency',
      'said',
      'listening',
    ]);
    expect(of('heard').at(-1)).toMatchObject({ text: 'When is the keynote?', isFinal: true });
    expect(mouth.spoken).toEqual(['It begins at nine.', 'The room is Hall A, on the first floor of the building.']); // prettier-ignore
    // From a little before the first sound that was noticed, so that no letter is missing
    // all 600 ms of it, and the 200 ms of silence that end a sentence
    expect(ears.heard[0]).toBeGreaterThan(790);
    const [latency] = of('latency');
    expect(latency?.firstSound).toBeGreaterThanOrEqual(latency?.firstWord ?? 0);
    expect((await runs(app))[0]).toMatchObject({ channel: 'voice', text: 'When is the keynote?', status: 'done' }); // prettier-ignore
  });

  it('is quiet at once when somebody speaks over it, and knows what was heard', async () => {
    const first = 'This is the first sentence of it.';
    const { speak, wait, of, types, say, model, got } = await talk(
      {
        heard: ['Tell me everything', 'Wait, which room?'],
        model: [`${first} And this is the second sentence. And this is a third one.`, 'Hall A.'],
        mouth: fakeMouth({ delayMs: 30 }),
      },
      { plays: false },
    );
    speak(600);
    await wait('said', 2);
    // The loudspeaker has played the first sentence and a little of the second
    say({ type: 'played', turn: 1, ms: first.length * 10 + 20 });
    // Quiet while they still speak, and not only when they have finished
    speak(600, 0);
    await wait('clear');
    expect(of('heard').filter(({ isFinal }) => isFinal)).toHaveLength(1);
    speak(0);
    const atClear = got.findIndex(({ type }) => type === 'clear');
    await wait('run', 2);
    await wait('latency', 2);
    const later = got
      .slice(atClear)
      .filter((message) => message.type === 'audio' && message.turn === 1);
    expect(later).toEqual([]);
    expect(of('said').map(({ text }) => text)).not.toContain('And this is a third one.');
    const messages = model.requests[1]?.messages ?? [];
    expect(messages.at(-2)).toEqual({ role: 'assistant', content: first });
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'Wait, which room?' });
    expect(types()).not.toContain('problem');
  });

  it('shows a prepared change, and can be typed to', async () => {
    const change = { session: world.session.id.slice(-6), shiftMinutes: 30, day: null, start: null, end: null, room: null, status: null, title: null }; // prettier-ignore
    const { say, wait, of, app } = await talk({
      model: [
        [['propose_schedule_changes', { changes: [change], reason: 'late' }]],
        'I prepared it.',
      ],
    });
    say({ type: 'text', text: 'The keynote is 30 minutes late' });
    await wait('speaking');
    const [proposal] = of('proposal');
    const res = await as(app, 'asha').call('get', `/orgs/${world.org.id}/proposals/${proposal?.proposalId ?? ''}`); // prettier-ignore
    expect(res.body).toMatchObject({ status: 'pending' });
    expect(of('tool')[0]?.label).toBe('Prepares a change for approval');
  });

  it('puts a sentence together that was spoken with a pause', async () => {
    const { speak, wait, of } = await talk({
      heard: ['The keynote', 'is late'],
      times: { endMs: 150 },
    });
    speak(400, 160);
    speak(400);
    await wait('run');
    expect(of('heard').findLast(({ isFinal }) => isFinal)?.text).toBe('The keynote is late');
  });

  it('goes on listening after a noise without words', async () => {
    const { speak, wait, of } = await talk({ heard: [''] });
    speak(400);
    await wait('listening', 3);
    expect(of('run')).toEqual([]);
  });

  it('can be interrupted with a button', async () => {
    const { say, wait, of } = await talk(
      { model: ['A long answer for you. '.repeat(5)] },
      { plays: false },
    );
    say({ type: 'text', text: 'x' });
    await wait('speaking');
    say({ type: 'interrupt' });
    await wait('clear');
    await wait('listening', 2);
    expect(of('problem')).toEqual([]);
  });

  it.each<[string, VoiceTimes, string]>([
    ['nobody says anything', { silenceMs: 50 }, 'silence'],
    ['the time is over', { talkMs: 50 }, 'time'],
  ])('ends when %s', async (_label, times, reason) => {
    const { wait, of } = await talk({ times });
    await wait('end');
    expect(of('end')).toEqual([{ type: 'end', reason }]);
  });

  it('ends with a reason when a provider breaks, and keeps the text when only the voice does', async () => {
    const ears = await talk();
    ears.ears.break();
    await ears.wait('end');
    expect(ears.of('end')).toEqual([{ type: 'end', reason: 'error' }]);
    await voiceServer?.close();
    server?.close();

    const mouth = await talk({ mouth: fakeMouth({ fails: true }) });
    mouth.say({ type: 'text', text: 'x' });
    await mouth.wait('problem');
    expect(mouth.of('said')[0]?.text).toBe('Fine.');
    expect(mouth.of('end')).toEqual([]);
  });

  it('closes when it gets something that is not in the protocol', async () => {
    const { line } = await talk();
    const closed = new Promise<number>((resolve) => line.once('close', resolve));
    line.send('{"type":"approve","all":true}');
    expect(await closed).toBe(1008);
  });

  it('ends when the server stops', async () => {
    const { of, line } = await talk();
    const closed = new Promise((resolve) => line.once('close', resolve));
    await voiceServer?.close();
    await closed;
    expect(of('end')).toEqual([{ type: 'end', reason: 'stopped' }]);
  });

  describe('a door', () => {
    const answerOf = (line: WebSocket) =>
      new Promise<number>((resolve) => {
        line.once('open', () => resolve(101));
        line.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        line.once('error', () => undefined);
      });

    it('opens only with a ticket, from our own page, and for a member', async () => {
      const { ticket, connect } = await setUp();
      const { path } = await ticket();
      expect(await answerOf(connect('/voice/nonsense'))).toBe(403);
      expect(await answerOf(connect(`${path.slice(0, -4)}AAAA`))).toBe(403);
      expect(await answerOf(connect(path, 'https://evil.example'))).toBe(403);
      expect(await answerOf(connect('/orgs'))).toBe(404);
      await MembershipModel.updateOne({ organizationId: world.org.id, userId: world.userId }, { role: 'viewer' }); // prettier-ignore
      expect(await answerOf(connect(path))).toBe(403);
      await MembershipModel.updateOne({ organizationId: world.org.id, userId: world.userId }, { role: 'owner' }); // prettier-ignore
      socket = connect(path);
      expect(await answerOf(socket)).toBe(101);
    });

    it('is closed when no speech service is connected', async () => {
      const runner = createRunner({ model: scripted('x'), logger, dailyTokens: 1000 });
      const voice = createVoiceServer({ voice: null, runner, logger, secret: 'x', isAllowedOrigin: () => true }); // prettier-ignore
      const { call } = as(testApp({}, { runner, voice }), 'asha');
      expect((await call('get', `/orgs/${world.org.id}/ai`)).body).toEqual({ assistant: true, voice: false }); // prettier-ignore
      expect((await call('post', `${world.base}/voice`, {})).status).toBe(503);
    });
  });
});
