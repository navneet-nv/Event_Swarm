import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  callableNumber,
  openingOf,
  type Call,
  type CallList,
  type CallTalk,
  type Person,
  type Proposal,
  type VoiceOut,
  type VoiceTicket,
} from '@elswarm/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createRunner, type Runner } from '../src/agents/runner.ts';
import { createHttpServer } from '../src/lib/http-server.ts';
import { createLogger } from '../src/lib/logger.ts';
import { carryOut } from '../src/modules/approvals/carry-out.ts';
import { CallModel } from '../src/modules/calls/call.models.ts';
import { createDialJob } from '../src/modules/calls/dial.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { suppress, SuppressionModel } from '../src/modules/messages/suppression.ts';
import { RunModel } from '../src/modules/runs/run.models.ts';
import { setStopped } from '../src/modules/stop-switch/stop-switch.service.ts';
import type { PhoneService } from '../src/phone/phone.ts';
import { fromMulaw, toMulaw } from '../src/voice/mulaw.ts';
import { createLowPass, loudness } from '../src/voice/pcm.ts';
import { createSpeaker } from '../src/voice/phone-talk.ts';
import { createVoiceServer, type VoiceServer } from '../src/voice/voice-server.ts';
import { as, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { fakeEars, fakeMouth, sound } from './helpers/fake-voice.ts';
import { callLinksTo } from './helpers/links.ts';
import { startStandInPhone, type Callee } from './helpers/stand-in-phone.ts';
import { noJobs, testApp, validEnv } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('the sound of a phone', () => {
  it('has the values of the standard', () => {
    // From the tables of ITU-T G.711
    const bytes = Buffer.from([0xff, 0x7f, 0x80, 0x00, 0xf0, 0x70, 0xa5]);
    const pcm = fromMulaw(bytes);
    const values = Array.from({ length: bytes.length }, (_, at) => pcm.readInt16LE(at * 2));
    expect(values).toEqual([0, 0, 32_124, -32_124, 120, -120, 6652]);
  });

  it('survives the way there and back with a small loss', () => {
    const pcm = sound(200, 8000);
    const back = fromMulaw(toMulaw(pcm));
    for (let at = 0; at < pcm.length; at += 2) {
      const [was, is] = [pcm.readInt16LE(at), back.readInt16LE(at)];
      expect(Math.abs(was - is)).toBeLessThanOrEqual(Math.abs(was) * 0.05 + 8);
    }
    const loudest = Buffer.alloc(4);
    loudest.writeInt16LE(32_767, 0);
    loudest.writeInt16LE(-32_768, 2);
    expect([...toMulaw(loudest)]).toEqual([0x80, 0x00]);
  });

  it('loses what a phone cannot carry, and nothing else', () => {
    const tone = (hertz: number) => {
      const pcm = Buffer.alloc(24_000);
      for (let at = 0; at < 12_000; at += 1) {
        pcm.writeInt16LE(Math.round(Math.sin((at / 24_000) * 2 * Math.PI * hertz) * 8000), at * 2);
      }
      return pcm;
    };
    const left = (hertz: number) => {
      const filter = createLowPass(24_000, 3400);
      const whole = tone(hertz);
      // In two pieces, which must leave no click at the seam
      const out = Buffer.concat([filter(whole.subarray(0, 7002)), filter(whole.subarray(7002))]);
      expect(out).toHaveLength(whole.length);
      return loudness(out.subarray(400)) / loudness(whole);
    };
    expect(left(300)).toBeCloseTo(1, 1);
    expect(left(2000)).toBeGreaterThan(0.9);
    expect(left(6000)).toBeLessThan(0.03);
    expect(left(9000)).toBeLessThan(0.03);
  });
});

it('only what the phone has played counts as heard', () => {
  const names: string[] = [];
  const line = { play: vi.fn(), mark: (name: string) => void names.push(name), clear: vi.fn() };
  const speaker = createSpeaker(line);
  speaker.play(1, sound(100, 24_000));
  speaker.play(1, sound(50, 24_000));
  speaker.play(2, sound(20, 24_000));
  expect(names.map((name) => speaker.readMark(name))).toEqual([
    { turn: 1, ms: 100 },
    { turn: 1, ms: 150 },
    { turn: 2, ms: 20 },
  ]);
  speaker.clear(1);
  // The service reports these as well when they are thrown away
  expect(names.map((name) => speaker.readMark(name))).toEqual([null, null, { turn: 2, ms: 20 }]);
  expect(speaker.readMark('somebody else')).toBeNull();
});

describe('before a call', () => {
  it.each([
    ['+91 98765 43210', '+919876543210'],
    ['+1 (415) 555-0123', '+14155550123'],
    ['98765 43210', null],
    ['0091 98765 43210', null],
    ['+0 1234 5678', null],
    ['+91 12', null],
    [null, null],
  ])('%s is %s', (typed, expected) => {
    expect(callableNumber(typed)).toBe(expected);
  });

  it('the first words say who calls and that it is an AI, in both languages', () => {
    const words = { name: 'Asha', organization: 'Robotics Club', event: 'Demo Fest', say: 'You are on at ten.', question: 'Is that fine?' }; // prettier-ignore
    expect(openingOf(words, 'en')).toBe(
      'Hello Asha! This is an AI assistant, calling for Robotics Club about Demo Fest. You are on at ten. Is that fine?',
    );
    expect(openingOf({ ...words, question: '' }, 'hi')).toContain('AI असिस्टेंट');
  });
});

describe('the phone service', () => {
  let standIn: Awaited<ReturnType<typeof startStandInPhone>> | null = null;
  afterEach(() => standIn?.close());
  const call = {
    to: '+919876543210',
    lineUrl: 'wss://api.test/line/a?x&"y',
    statusUrl: 'https://api.test/status/a',
    ringSeconds: 35,
    maxSeconds: 330,
  };

  it('is asked as its documentation says', async () => {
    standIn = await startStandInPhone({ onCall: () => 'ring' });
    expect(await standIn.phone.dial(call)).toEqual({ kind: 'started', providerId: 'CA0' });
    expect(standIn.callees[0]?.asked).toEqual({
      To: '+919876543210',
      From: '+14155550123',
      Twiml:
        '<Response><Connect><Stream url="wss://api.test/line/a?x&amp;&quot;y"/></Connect></Response>',
      Timeout: '35',
      TimeLimit: '330',
      StatusCallback: 'https://api.test/status/a',
      StatusCallbackEvent: 'completed',
    });
    await standIn.phone.hangUp('CA0');
    expect(standIn.hungUp).toEqual(['CA0']);
  });

  it.each([
    [400, 21211, 'refused', 'This is not a number that can be called.'],
    [400, 21215, 'refused', 'The phone service may not call this country.'],
    [400, 99999, 'refused', 'The phone service did not accept this number.'],
    [401, 20003, 'later', 'The phone service does not accept our account.'],
    [429, 20429, 'later', 'The service is busy.'],
    [503, undefined, 'later', 'The service is busy.'],
  ])('%i %s means %s', async (status, code, kind, reason) => {
    standIn = await startStandInPhone({ onCall: () => ({ status, ...(code && { code }) }) });
    expect(await standIn.phone.dial(call)).toEqual({ kind, reason });
  });

  it('never says "not started" when it cannot know that', async () => {
    standIn = await startStandInPhone({ onCall: () => 'break' });
    await expect(standIn.phone.dial(call)).rejects.toThrow();
  });
});

/** A time zone in which it is this hour now, so that the tests pass by day and by night. */
function zoneWhereItIs(hour: number): string {
  const ahead = ((hour - new Date().getUTCHours() + 36) % 24) - 12;
  if (ahead === 0) return 'UTC';
  return `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
}

describe('calling people', () => {
  useTestDb();
  let world: World;
  let ben: Person;
  let server: Server | null = null;
  let voice: VoiceServer | null = null;
  let runner: Runner | null = null;
  let standIn: Awaited<ReturnType<typeof startStandInPhone>> | null = null;
  const setZone = (timezone: string) =>
    EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { timezone });
  beforeEach(async () => {
    world = await makeWorld(testApp(), 'asha');
    await setZone(zoneWhereItIs(12));
    await world.call('patch', `/orgs/${world.org.id}/people/${world.speaker.id}`, {
      phone: '+91 98765 43210',
      version: world.speaker.version,
    });
    ben = await world.make<Person>(`/orgs/${world.org.id}/people`, {
      name: 'Ben',
      phone: '+91 98765 00000',
    });
  });
  afterEach(async () => {
    standIn?.close();
    await voice?.close();
    await runner?.close();
    server?.closeAllConnections();
    server?.close();
    [standIn, voice, runner, server] = [null, null, null, null];
  });

  type Setup = {
    phone?: Parameters<typeof startStandInPhone>[0];
    model?: Parameters<typeof scripted>;
    heard?: string[];
    mouth?: ReturnType<typeof fakeMouth>;
  };
  const YES = [['finish_call', { result: 'yes', note: 'Comes at half past nine.' }]] as [string, object][]; // prettier-ignore
  /** The whole server, with a phone service that really connects to it. */
  async function setUp(setup: Setup = {}) {
    const { model = [YES, 'Thank you, goodbye!'], heard = ['Yes, I can come'], mouth = fakeMouth() } = setup; // prettier-ignore
    const service = (standIn = await startStandInPhone(setup.phone));
    const scriptedModel = scripted(...model);
    const answers = (runner = createRunner({ model: scriptedModel, logger, dailyTokens: 10_000 }));
    const ears = fakeEars(...heard);
    const talks = (voice = createVoiceServer({
      voice: { ears: ears.ears, mouth: mouth.mouth },
      runner: answers,
      logger,
      secret: validEnv.LINK_SECRET,
      isAllowedOrigin: () => true,
      phone: service.phone,
      times: { endMs: 200, greetingMs: 50 },
    }));
    const app = testApp({}, { runner: answers, voice: talks, phone: service.phone });
    const http = (server = createHttpServer(app));
    talks.attach(http);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const { port } = http.address() as AddressInfo;
    const { call } = as(app, 'asha');
    const proposals = `/orgs/${world.org.id}/proposals`;
    const post = (changes: object = {}) =>
      call('post', proposals, {
        eventId: world.event.id,
        reason: '',
        action: {
          kind: 'phone.start_calls',
          say: 'The keynote begins at half past nine.',
          question: 'Can you be there?',
          language: 'en',
          personIds: [world.speaker.id],
          ...changes,
        },
      });
    const approve = ({ id, hash }: Proposal) =>
      call('post', `${proposals}/${id}/approve`, { hash });
    /** Approves it, and does what the worker does, one step after the other. */
    async function start(changes: object = {}) {
      const proposal = (await post(changes)).body as Proposal;
      const approved = await approve(proposal);
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      await carryOut(world.org.id, proposal.id, noJobs);
      const list = await CallModel.findOne({ organizationId: world.org.id }).sort({ _id: -1 });
      return list?.listId.toString() ?? '';
    }
    const look = (listId: string, options: { now?: Date; phone?: PhoneService } = {}) =>
      createDialJob({
        jobs: noJobs,
        phone: options.phone ?? service.phone,
        links: callLinksTo(port),
        logger,
        paceMs: 1,
        ...(options.now && { now: () => options.now as Date }),
      })({ organizationId: world.org.id, listId, round: 1 });
    const readCalls = async (listId: string) =>
      ((await call('get', `/orgs/${world.org.id}/call-lists/${listId}/calls`)).body as { data: Call[] }).data; // prettier-ignore
    const readList = async () =>
      ((await call('get', `${world.base}/call-lists`)).body as { data: CallList[] }).data[0];
    const until = (check: () => Promise<void> | void) =>
      vi.waitFor(check, { timeout: 5000, interval: 10 });
    const callee = (at = 0) => service.callees[at] as Callee;
    return { ...service, app, call, port, post, approve, start, look, readCalls, readList, until, callee, mouth, model: scriptedModel }; // prettier-ignore
  }

  it('shows who is called and what is said first, and no whole number', async () => {
    const { post } = await setUp();
    const carl = await world.make<Person>(`/orgs/${world.org.id}/people`, { name: 'Carl', phone: '98765 43210' }); // prettier-ignore
    await suppress(world.org.id, '+919876500000', 'no_more_calls');
    const res = await post({ personIds: [world.speaker.id, ben.id, carl.id] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Proposal).preview).toEqual({
      kind: 'phone.start_calls',
      language: 'en',
      people: [{ name: 'Dr. Maya Patel', number: '+91 … 3210' }],
      withoutNumber: ['Carl'],
      refused: 1,
      question: 'Can you be there?',
      opening:
        'Hello Dr. Maya Patel! This is an AI assistant, calling for Org of asha about Demo Fest. The keynote begins at half past nine. Can you be there?',
    });
    expect((await post({ personIds: [carl.id] })).body).toMatchObject({
      status: 400,
      detail:
        'None of these people can be called. A number needs its country code, like +91 98765 43210.',
    });
  });

  it('cannot be approved without a phone service, or at night', async () => {
    const { post, approve } = await setUp();
    const proposal = (await post()).body as Proposal;
    const path = `/orgs/${world.org.id}/proposals/${proposal.id}/approve`;
    const without = await as(testApp(), 'asha').call('post', path, { hash: proposal.hash });
    expect(without.body).toMatchObject({
      status: 503,
      detail: 'No phone service is connected, so nobody can be called. You can practise the call.',
    });
    for (const [hour, status] of [[8, 409], [21, 409], [9, 200]] as const) {
      await setZone(zoneWhereItIs(hour));
      expect((await approve(proposal)).status, String(hour)).toBe(status);
    } // prettier-ignore
  });

  it('calls, says the approved words, understands the answer, writes it down and hangs up', async () => {
    const parts = await setUp();
    const { start, look, readCalls, readList, until, callee, mouth, model, call } = parts;
    const listId = await start();
    await look(listId);
    await until(async () => expect((await readCalls(listId))[0]?.status).toBe('talking'));
    expect(callee().to).toBe('+919876543210');
    await until(() => expect(callee().heardMs).toBeGreaterThan(1000));
    callee().speak(600);
    await until(async () => expect((await readCalls(listId))[0]?.status).toBe('done'));

    expect(mouth.spoken.slice(0, 4)).toEqual([
      'Hello Dr. Maya Patel!',
      'This is an AI assistant, calling for Org of asha about Demo Fest.',
      'The keynote begins at half past nine.',
      'Can you be there?',
    ]);
    expect(mouth.spoken.at(-1)).toBe('Thank you, goodbye!');
    // It heard the last word before the line was closed
    expect(callee().heardMs).toBeCloseTo(mouth.spoken.join('').length * 10, -2);
    expect(callee().isEnded).toBe(true);
    expect(parts.problems).toEqual([]);

    const [done] = await readCalls(listId);
    expect(done).toMatchObject({ name: 'Dr. Maya Patel', result: 'yes', note: 'Comes at half past nine.', problem: null }); // prettier-ignore
    await look(listId);
    expect(await readList()).toMatchObject({
      status: 'finished',
      counts: { done: 1, waiting: 0 },
      results: { yes: 1, no: 0 },
    });
    const talk = await call('get', `/orgs/${world.org.id}/calls/${done?.id ?? ''}/talk`);
    expect((talk.body as CallTalk).lines).toEqual([
      { by: 'agent', text: mouth.spoken.slice(0, 4).join(' ') },
      { by: 'person', text: 'Yes, I can come' },
      { by: 'agent', text: 'Thank you, goodbye!' },
    ]);
    // The model knows the name and the sessions of this person, and nothing about how to reach them
    const asked = JSON.stringify(model.requests);
    expect(asked).toContain('Opening keynote');
    expect(asked).not.toContain('98765');
    expect(model.requests[0]?.tools.map(({ name }) => name)).toEqual(['finish_call']);
    // Nobody finds it among their own questions to the assistant
    expect((await call('get', `${world.base}/runs`)).body).toMatchObject({ data: [] });
    expect(await RunModel.countDocuments({ organizationId: world.org.id, audience: 'callee' })).toBe(1); // prettier-ignore
  });

  it('says the first words to their end, and then answers what was said in between', async () => {
    const { start, look, until, callee, mouth, model } = await setUp({
      phone: { plays: false },
      heard: ['Who is this?'],
      model: ['I am an AI assistant of the organisers.'],
    });
    await look(await start());
    await until(() => expect(mouth.spoken).toContain('Can you be there?'));
    callee().speak(600);
    await until(() => expect(mouth.spoken).toContain('I am an AI assistant of the organisers.'));
    expect(callee().clears).toBe(0);
    expect(model.requests[0]?.messages.at(-1)?.content).toBe('Who is this?');
    // From then on it can be interrupted as always
    callee().speak(600);
    await until(() => expect(callee().clears).toBe(1));
  });

  it.each([
    ['busy', 'no_answer', 'The line was busy.'],
    ['no-answer', 'no_answer', 'Nobody answered.'],
    ['failed', 'failed', 'The number could not be reached.'],
  ])('a call that is %s ends as %s', async (news, status, problem) => {
    const { start, look, readCalls, callee } = await setUp({ phone: { onCall: () => 'ring' } });
    const listId = await start();
    await look(listId);
    expect(await readCalls(listId)).toMatchObject([{ status: 'ringing' }]);
    // Twice, as services sometimes do
    expect(await callee().report(news)).toBe(204);
    expect(await callee().report('completed')).toBe(204);
    expect(await readCalls(listId)).toMatchObject([{ status, problem, seconds: null }]);
  });

  it('nobody is called twice, even if we do not know whether the phone rang', async () => {
    const { start, look, readCalls, callees } = await setUp({ phone: { onCall: () => 'break' } });
    const listId = await start();
    await look(listId);
    await look(listId);
    expect(callees).toHaveLength(1);
    expect(await readCalls(listId)).toMatchObject([
      { status: 'unknown', problem: 'We do not know whether the phone rang.' },
    ]);
  });

  it('a busy service is asked again later, three times at most', async () => {
    const { start, look, readCalls, callees } = await setUp({ phone: { onCall: () => ({ status: 429 }) } }); // prettier-ignore
    const listId = await start();
    await look(listId);
    expect(await readCalls(listId)).toMatchObject([{ status: 'waiting' }]);
    await look(listId);
    expect(callees).toHaveLength(1);
    for (const _ of [1, 2, 3]) {
      await CallModel.updateMany({ organizationId: world.org.id }, { notBefore: new Date(0) });
      await look(listId);
    }
    expect(callees).toHaveLength(3);
    expect(await readCalls(listId)).toMatchObject([{ status: 'failed', problem: 'The service is busy.' }]); // prettier-ignore
  });

  it('the line of a call opens once, and only with its own address', async () => {
    const { start, look, callee, until, readCalls } = await setUp({ phone: { onCall: () => 'ring' } }); // prettier-ignore
    const listId = await start();
    await look(listId);
    const url = /url="([^"]+)"/.exec(callee().asked['Twiml'] ?? '')?.[1] ?? '';
    const open = (address: string) =>
      new Promise<number>((resolve) => {
        const socket = new WebSocket(address);
        socket.on('open', () => resolve(101));
        socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        socket.on('error', () => undefined);
      });
    // The first letter of the signature. The last one has bits that do not count.
    const wrong = url.replace(
      /\.([\w-])([\w-]{42})$/,
      (_all, first: string, rest: string) => `.${first === 'A' ? 'B' : 'A'}${rest}`,
    );
    expect(wrong).not.toBe(url);
    expect(await open(wrong)).toBe(403);
    expect(await open(url)).toBe(101);
    expect(await open(url)).toBe(403);
    await until(async () => expect((await readCalls(listId))[0]?.status).toBe('talking'));
  });

  it('the stop switch ends calls that ring and calls in which somebody talks', async () => {
    let first = true;
    const onCall = () => (first ? ((first = false), 'answer' as const) : ('ring' as const));
    const { start, look, readCalls, readList, hungUp, callee, until } = await setUp({ phone: { onCall } }); // prettier-ignore
    const listId = await start({ personIds: [world.speaker.id, ben.id] });
    await look(listId);
    await until(async () => expect((await readCalls(listId)).map(({ status }) => status).toSorted()).toEqual(['ringing', 'talking'])); // prettier-ignore
    await setStopped({ id: world.org.id, role: 'owner', userId: world.userId }, true);
    await look(listId);
    expect(hungUp.toSorted()).toEqual(['CA0', 'CA1']);
    await until(() => expect(callee().isEnded).toBe(true));
    const problem = 'All actions were stopped.';
    expect(await readCalls(listId)).toMatchObject([
      { status: 'cancelled', problem },
      { status: 'cancelled', problem },
    ]);
    expect((await readList())?.status).toBe('stopped');
  });

  it('somebody who talks is not talked to any longer when everything is stopped', async () => {
    const { start, look, until, callee } = await setUp();
    await look(await start());
    await until(() => expect(callee().heardMs).toBeGreaterThan(0));
    await setStopped({ id: world.org.id, role: 'owner', userId: world.userId }, true);
    await until(() => expect(callee().isEnded).toBe(true));
  });

  it('whoever does not want calls is not called again', async () => {
    const no = [['finish_call', { result: 'no_more_calls', note: null }]] as [string, object][];
    const { start, look, until, callee, readCalls, post } = await setUp({ model: [no, 'Sorry to have disturbed you.'] }); // prettier-ignore
    const listId = await start();
    await look(listId);
    await until(() => expect(callee().heardMs).toBeGreaterThan(1000));
    callee().speak(600);
    await until(async () => expect((await readCalls(listId))[0]?.status).toBe('done'));
    expect(await SuppressionModel.findOne({ organizationId: world.org.id })).toMatchObject({
      address: '+919876543210',
      reason: 'no_more_calls',
    });
    expect((await post()).status).toBe(400);
  });

  it('nobody is called after nine in the evening, even if it was approved before', async () => {
    const { start, look, readCalls, callees } = await setUp();
    const listId = await start();
    const evening = new Date();
    evening.setUTCHours(evening.getUTCHours() + 9);
    await look(listId, { now: evening });
    expect(callees).toHaveLength(0);
    const [call] = await readCalls(listId);
    expect(call?.status).toBe('cancelled');
    expect(call?.problem).toMatch(/^It is 21:\d\d there\. People are only called between 9:00 and 21:00\.$/);
  }); // prettier-ignore

  it('when something breaks, people hear an excuse instead of silence', async () => {
    const { start, look, until, callee, mouth, readCalls } = await setUp({
      model: [() => { throw new Error('the model is gone'); }],
    }); // prettier-ignore
    const listId = await start();
    await look(listId);
    await until(() => expect(callee().heardMs).toBeGreaterThan(1000));
    callee().speak(600);
    await until(async () => expect((await readCalls(listId))[0]?.status).toBe('done'));
    expect(mouth.spoken.at(-1)).toMatch(/^I am sorry, something does not work on my side/);
    expect(await readCalls(listId)).toMatchObject([{ result: null }]);
  });

  it('can be practised in the browser, and nothing of that is saved', async () => {
    const { post, call, port, callees } = await setUp();
    const proposal = (await post()).body as Proposal;
    const res = await call('post', `/orgs/${world.org.id}/proposals/${proposal.id}/practice`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/v1${(res.body as VoiceTicket).path}`);
    const got: VoiceOut[] = [];
    socket.on('message', (data: Buffer) => {
      const message = JSON.parse(data.toString()) as VoiceOut;
      got.push(message);
      if (message.type === 'audio') socket.send(JSON.stringify({ type: 'played', turn: message.turn, ms: 60_000 })); // prettier-ignore
    });
    const find = (type: VoiceOut['type']) => got.filter((message) => message.type === type);
    await vi.waitFor(() => expect(find('said')).toHaveLength(4), 5000);
    expect(find('said')[0]).toMatchObject({ text: 'Hello Dr. Maya Patel!' });
    socket.send(JSON.stringify({ type: 'text', text: 'Yes' }));
    await vi.waitFor(() => expect(find('end')).toEqual([{ type: 'end', reason: 'agent' }]), 5000);
    expect(find('result')).toEqual([
      { type: 'result', result: 'yes', note: 'Comes at half past nine.' },
    ]);
    expect(callees).toHaveLength(0);
    expect(await CallModel.countDocuments({ organizationId: world.org.id })).toBe(0);
    expect((await call('get', `${world.base}/runs`)).body).toMatchObject({ data: [] });
    socket.terminate();
  });

  it('the assistant prepares calls, with the right time and without a number', async () => {
    await setZone('Asia/Kolkata');
    const session = world.session.id.slice(-6);
    const calls = (say: string) => ({ say, question: 'Is that fine?', sessions: [session], language: 'en', reason: 'Late' }); // prettier-ignore
    const { call, model } = await setUp({
      model: [
        [['propose_calls', calls('We start at 9:45.')]],
        [['propose_calls', calls('We start at 9:00.')]],
        'I prepared the call.',
      ],
    });
    const run = await call('post', `${world.base}/runs`, { text: 'Call the speaker of the keynote' });
    await call('get', `${world.base}/runs/${(run.body as { id: string }).id}/events`);
    const told = model.requests.map(({ messages }) => messages.at(-1)?.content ?? '');
    expect(told[1]).toContain('No session starts or ends at 09:45.');
    expect(JSON.parse(told[2] ?? '')).toEqual({
      status: 'waiting for approval, nobody was called',
      people: 1,
      withoutNumber: 0,
      doNotWantCalls: 0,
    });
    expect(JSON.stringify(model.requests)).not.toContain('98765');
  }); // prettier-ignore
});
