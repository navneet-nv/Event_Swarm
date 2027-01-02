import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Campaign, Delivery, Person, Proposal, Session } from '@elswarm/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { timesIn, wrongFacts } from '../src/agents/facts.ts';
import { createRunner, type Runner } from '../src/agents/runner.ts';
import type { Email, EmailSender } from '../src/email/email-sender.ts';
import { createResend } from '../src/email/resend.ts';
import { isSigned } from '../src/email/webhook.ts';
import { createLogger } from '../src/lib/logger.ts';
import { carryOut } from '../src/modules/approvals/carry-out.ts';
import { CampaignModel, DeliveryModel } from '../src/modules/messages/campaign.models.ts';
import { createCampaignJob } from '../src/modules/messages/send-campaign.ts';
import { suppress, SuppressionModel } from '../src/modules/messages/suppression.ts';
import { as, at, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { testLinks } from './helpers/links.ts';
import { noJobs, testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('the facts in a message', () => {
  const event = { timezone: 'Asia/Kolkata' } as never;
  const moment = (time: string) => new Date(`2035-03-01T${time}:00+05:30`);
  const sessions = [{ startsAt: moment('09:00'), endsAt: moment('18:30') }] as never;
  const rooms = [{ name: 'Hall A' }, { name: 'Computer Lab 1' }] as never;
  const check = (text: string, planned: { startsAt: string; endsAt: string }[] = []) =>
    wrongFacts(text, { event, rooms, sessions }, planned);

  it.each([
    ['at 9:00, 09.30 and 21:05', ['09:00', '09:30', '21:05']],
    ['at 9 am, 6:30 PM and 12 am', ['18:30', '09:00', '00:00']],
    ['room 12, 300 seats, 2035-03-01, 10 people, v1.2', []],
  ])('times: %s', (text, expected) => {
    expect(timesIn(text).toSorted()).toEqual(expected.toSorted());
  });

  it('have to be planned', () => {
    expect(check('The keynote is at 9:00 in Hall A. It ends at 6:30. See you in Lab 1.')).toEqual([]);
    expect(check('Now at 9:30 in Hall B')).toEqual([
      'No session starts or ends at 09:30.',
      'There is no room called Hall B.',
    ]);
    // A change that waits for approval counts as planned
    const planned = [{ startsAt: moment('09:30').toISOString(), endsAt: moment('10:30').toISOString() }];
    expect(check('Now at 9:30', planned)).toEqual([]);
  }); // prettier-ignore
});

describe('Resend', () => {
  let server: Server | null = null;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });
  const email: Email = {
    key: 'delivery-1',
    to: 'asha@example.test',
    subject: 'Hello',
    text: 'Hi',
    fromName: 'Robotics "Club"\r\nBcc: x@y.test',
    replyTo: 'ben@example.test',
    unsubscribeUrl: 'https://api.test/u/1',
    tags: { org: 'o', delivery: 'd' },
  };
  async function serve(...answers: [status: number, body: object][]) {
    const seen: { headers: Record<string, unknown>; body: Record<string, unknown> }[] = [];
    server = createServer((req, res) => {
      let text = '';
      req.on('data', (part: Buffer) => (text += part.toString()));
      req.on('end', () => {
        seen.push({ headers: req.headers, body: JSON.parse(text) as Record<string, unknown> });
        const [status, body] = answers[Math.min(seen.length, answers.length) - 1] ?? [0, {}];
        // 0 = the line breaks after the email was taken
        if (status === 0) req.socket.destroy();
        else res.writeHead(status).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { seen, sender: createResend({ apiKey: 'k', from: 'events@el.test', url, timeoutMs: 500 }) };
  } // prettier-ignore

  it('is asked in the right way, from our own address', async () => {
    const { seen, sender } = await serve([200, { id: 'r1' }]);
    expect(await sender.send(email)).toEqual({ kind: 'sent', providerId: 'r1' });
    expect(seen[0]?.headers).toMatchObject({ authorization: 'Bearer k', 'idempotency-key': 'delivery-1' });
    expect(seen[0]?.body).toEqual({
      from: '"Robotics ClubBcc: x@y.test" <events@el.test>',
      to: ['asha@example.test'],
      subject: 'Hello',
      text: 'Hi',
      reply_to: 'ben@example.test',
      headers: {
        'List-Unsubscribe': '<https://api.test/u/1>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      tags: [{ name: 'org', value: 'o' }, { name: 'delivery', value: 'd' }],
    });
  }); // prettier-ignore

  it('asks again with the same key when the line breaks, and only then says that it does not know', async () => {
    const good = await serve([0, {}], [200, { id: 'r1' }]);
    expect(await good.sender.send(email)).toMatchObject({ kind: 'sent' });
    expect(good.seen.map(({ headers }) => headers['idempotency-key'])).toEqual(['delivery-1', 'delivery-1']); // prettier-ignore
    server?.close();
    await expect((await serve([0, {}])).sender.send(email)).rejects.toThrow('could not be reached');
  });

  it.each([
    [422, 'missing_required_field', 'refused'],
    [429, 'rate_limit_exceeded', 'later'],
    [429, 'daily_quota_exceeded', 'later'],
    [401, 'missing_api_key', 'later'],
    [403, 'validation_error', 'later'],
    [409, 'concurrent_idempotent_requests', 'later'],
    [503, 'service_unavailable', 'later'],
  ])('%i %s means %s', async (status, name, kind) => {
    const { sender } = await serve([status, { name, message: 'secret detail' }]);
    const result = await sender.send(email);
    expect(result.kind).toBe(kind);
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('the signature of the email service', () => {
  // The example of docs.svix.com/receiving/verifying-payloads/how-manual
  const secret = 'whsec_plJ3nmyCDGBKInavdOK15jsl';
  const body = '{"event_type":"ping","data":{"success":true}}';
  const headers = {
    id: 'msg_loFOjxBNrRLzqYUf',
    timestamp: '1731705121',
    signature: 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=',
  };
  const now = 1_731_705_121_000;

  it('is accepted as in their own example, and nothing else is', () => {
    expect(isSigned(secret, body, headers, now)).toBe(true);
    const both = { ...headers, signature: `v2,AAAA v1,AAAA ${headers.signature}` };
    expect(isSigned(secret, body, both, now)).toBe(true);
    expect(isSigned(secret, `${body} `, headers, now)).toBe(false);
    expect(isSigned(secret, body, headers, now + 6 * 60_000)).toBe(false);
    expect(isSigned(secret, body, { ...headers, id: 'other' }, now)).toBe(false);
    expect(isSigned('whsec_AAAA', body, headers, now)).toBe(false);
    const wrongVersion = headers.signature.replace('v1,', 'v2,');
    expect(isSigned(secret, body, { ...headers, signature: wrongVersion }, now)).toBe(false);
    expect(isSigned(secret, body, { id: headers.id, timestamp: 'x', signature: 'v1,' }, now)).toBe(false);
  }); // prettier-ignore
});

describe('a message', () => {
  useTestDb();
  const WEBHOOK = `whsec_${Buffer.from('a secret of 24 letters!!').toString('base64')}`;
  const withEmail = {
    RESEND_API_KEY: 'k',
    EMAIL_FROM: 'events@el.test',
    RESEND_WEBHOOK_SECRET: WEBHOOK,
  };
  const app = testApp(withEmail); // prettier-ignore
  let world: World;
  let ben: Person;
  let runner: Runner | null = null;
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
    ben = await world.make<Person>(`/orgs/${world.org.id}/people`, {
      name: 'Ben',
      email: 'ben@example.test',
    });
  });
  afterEach(async () => {
    await runner?.close();
    runner = null;
  });

  const body = (changes: object = {}) => ({
    eventId: world.event.id,
    reason: 'The keynote moved',
    action: {
      kind: 'message.send_campaign',
      subject: 'News about {{event}}',
      text: 'Hello {{name}},\nsee {{link}}.',
      personIds: [world.speaker.id, ben.id],
      ...changes,
    },
  });
  const post = (changes?: object) =>
    world.call('post', `/orgs/${world.org.id}/proposals`, body(changes));
  const approve = (proposal: Proposal, using = app) =>
    as(using, 'asha').call('post', `/orgs/${world.org.id}/proposals/${proposal.id}/approve`, {
      hash: proposal.hash,
    });
  const sent: Email[] = [];
  const sender = (answer?: (email: Email) => void): EmailSender => ({
    perSecond: 1000,
    send(email) {
      answer?.(email);
      sent.push(email);
      return Promise.resolve({ kind: 'sent', providerId: 'x' });
    },
  });
  /** Approves it and does what the worker would do. Returns the ID of the campaign. */
  async function sendIt(changes?: object, email = sender()) {
    sent.length = 0;
    const proposal = (await post(changes)).body as Proposal;
    expect((await approve(proposal)).status).toBe(200);
    expect(await carryOut(world.org.id, proposal.id, noJobs)).toBe('done');
    const campaign = await CampaignModel.findOne({ organizationId: world.org.id }).sort({
      _id: -1,
    });
    const campaignId = campaign?.id as string;
    const job = createCampaignJob({ jobs: noJobs, email, links: testLinks });
    await job({ organizationId: world.org.id, campaignId, part: 1 });
    return campaignId;
  }
  const deliveries = async (campaignId: string) =>
    (
      (await world.call('get', `/orgs/${world.org.id}/campaigns/${campaignId}/deliveries`))
        .body as {
        data: Delivery[];
      }
    ).data;

  it('shows who gets what, and reaches nobody before a person approves it', async () => {
    const carl = await world.make<Person>(`/orgs/${world.org.id}/people`, { name: 'Carl' });
    await suppress(world.org.id, 'ben@example.test', 'unsubscribed');
    const res = await post({ personIds: [world.speaker.id, ben.id, carl.id] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Proposal).preview).toEqual({
      kind: 'message.send_campaign',
      subject: 'News about {{event}}',
      text: 'Hello {{name}},\nsee {{link}}.',
      recipients: 1,
      withoutAddress: ['Carl'],
      unsubscribed: 1,
      examples: [
        {
          name: 'Dr. Maya Patel',
          subject: 'News about Demo Fest',
          text: 'Hello Dr. Maya Patel,\nsee (the public page of the event).',
        },
      ],
    });
    expect(await CampaignModel.countDocuments({ organizationId: world.org.id })).toBe(0);
  });

  it('arrives with the name of the organisation, a way to answer and a way to leave', async () => {
    const campaignId = await sendIt();
    expect(sent.map(({ to }) => to).toSorted()).toEqual(['ben@example.test', 'maya-asha@example.test']);
    const mail = sent.find(({ to }) => to === 'ben@example.test');
    expect(mail).toMatchObject({
      subject: 'News about Demo Fest',
      fromName: 'Org of asha',
      replyTo: 'asha@example.test',
      tags: { org: world.org.id },
    });
    expect(mail?.text).toMatch(/^Hello Ben,\nsee http:\/\/localhost:5273\.\n\n--\nOrg of asha sent this to you because you are part of Demo Fest\.\nNo more emails from them: http:\/\/localhost:5273\/unsubscribe\/\S+$/);
    expect(mail?.unsubscribeUrl).toMatch(/^http:\/\/localhost:4100\/api\/v1\/unsubscribe\//);
    expect(await deliveries(campaignId)).toMatchObject([
      { name: 'Ben', status: 'sent' },
      { name: 'Dr. Maya Patel', status: 'sent' },
    ]);
    const list = await world.call('get', `${world.base}/campaigns`);
    expect((list.body as { data: Campaign[] }).data).toMatchObject([
      { subject: 'News about {{event}}', status: 'finished', counts: { sent: 2, failed: 0 } },
    ]);
    // Addresses are nobody's business, not even in the own organisation's list
    expect(JSON.stringify(await deliveries(campaignId))).not.toContain('@');
  }); // prettier-ignore

  it.each([
    ['nobody', { personIds: [] }],
    ['a placeholder that we do not know', { text: 'Hello {{surname}}' }],
    ['a second line in the subject', { subject: 'Hi\r\nBcc: x@y.test' }],
    ['a person twice', { personIds: ['a'.repeat(24), 'a'.repeat(24)] }],
  ])('is refused with %s', async (_label, changes) => {
    expect((await post(changes)).status).toBe(400);
  });

  it('is refused when nobody of them can be reached', async () => {
    const carl = await world.make<Person>(`/orgs/${world.org.id}/people`, { name: 'Carl' });
    expect((await post({ personIds: [carl.id] })).body).toMatchObject({
      status: 400,
      detail: 'None of these people can be reached by email.',
    });
  });

  it('cannot be approved while no email service is connected', async () => {
    const without = testApp();
    const proposal = (await post()).body as Proposal;
    const res = await approve(proposal, without);
    expect(res.body).toMatchObject({
      status: 503,
      detail: 'No email service is connected, so this cannot be sent. You can copy the text.',
    });
    const path = `/orgs/${world.org.id}/messages/status`;
    expect((await as(without, 'asha').call('get', path)).body).toEqual({
      email: false,
      phone: false,
      payments: false,
    });
    expect((await world.call('get', path)).body).toEqual({
      email: true,
      phone: false,
      payments: false,
    });
  });

  it('does not reach somebody who leaves between the approval and the sending', async () => {
    const campaignId = await sendIt({}, sender());
    const [link = ''] = /\/unsubscribe\/\S+$/.exec(sent[0]?.text ?? '') ?? [];
    // Without signing in, as the button of a mail program does it
    const left = await request(app)
      .post(`/api/v1${link}`)
      .type('form')
      .send({ 'List-Unsubscribe': 'One-Click' });
    expect(left.status).toBe(204);
    const gone = sent[0]?.to;
    expect(await SuppressionModel.find({ organizationId: world.org.id })).toMatchObject([
      { address: gone, reason: 'unsubscribed' },
    ]);
    expect((await request(app).post('/api/v1/unsubscribe/x.y')).status).toBe(403);
    expect(await deliveries(campaignId)).toHaveLength(2);

    // Approved before, but sent after: the second person leaves while the first one is written to
    await SuppressionModel.collection.deleteMany({});
    const people = { [world.speaker.id]: 'maya-asha@example.test', [ben.id]: 'ben@example.test' };
    sent.length = 0;
    const proposal = (await post()).body as Proposal;
    await approve(proposal);
    await carryOut(world.org.id, proposal.id, noJobs);
    await suppress(world.org.id, 'ben@example.test', 'unsubscribed');
    const campaign = await CampaignModel.findOne({ organizationId: world.org.id }).sort({
      _id: -1,
    });
    const job = createCampaignJob({ jobs: noJobs, email: sender(), links: testLinks });
    await job({ organizationId: world.org.id, campaignId: campaign?.id as string, part: 1 });
    expect(sent.map(({ to }) => to)).toEqual([people[world.speaker.id]]);
    expect(await deliveries(campaign?.id as string)).toMatchObject([
      { name: 'Ben', status: 'cancelled', problem: 'They do not get emails any more.' },
      { name: 'Dr. Maya Patel', status: 'sent' },
    ]);
  });

  describe('news from the email service', () => {
    const tell = (event: object, secret = WEBHOOK) => {
      const text = JSON.stringify(event);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const key = Buffer.from(secret.replace('whsec_', ''), 'base64');
      const signature = createHmac('sha256', key)
        .update(`m1.${timestamp}.${text}`)
        .digest('base64');
      return request(app)
        .post('/api/v1/webhooks/resend')
        .set({ 'svix-id': 'm1', 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` })
        .type('json')
        .send(text);
    };
    const about = (type: string, tags: object | undefined, more = {}) => ({
      type,
      data: { email_id: 'x', tags, ...more },
    });

    it('is believed only with the right signature, and may come twice', async () => {
      const campaignId = await sendIt();
      const mail = sent.find(({ to }) => to === 'ben@example.test');
      const bounced = about('email.bounced', mail?.tags, { bounce: { type: 'Permanent' } });
      expect((await tell(bounced, 'whsec_AAAA')).status).toBe(403);
      for (const _ of [1, 2]) {
        expect((await tell(about('email.delivered', mail?.tags))).status).toBe(204);
      }
      expect(await deliveries(campaignId)).toMatchObject([{ status: 'delivered' }, { status: 'sent' }]);
      for (const _ of [1, 2]) expect((await tell(bounced)).status).toBe(204);
      expect(await deliveries(campaignId)).toMatchObject([
        { status: 'failed', problem: 'This address does not exist.' },
        { status: 'sent' },
      ]);
      // The next message leaves this address out by itself
      expect(((await post()).body as Proposal).preview).toMatchObject({ recipients: 1, unsubscribed: 1 });
    }); // prettier-ignore

    it.each([
      [2, 'sending'],
      [3, 'stopped'],
    ])('ends a campaign when too many addresses are bad: %i of 50', async (bad, status) => {
      const scope = { organizationId: world.org.id, campaignId: '' };
      const values = { organizationId: world.org.id, eventId: world.event.id, by: ben.id };
      const [campaign] = await CampaignModel.create([{ ...values, subject: 'x', text: 'y', touchedAt: new Date() }]);
      scope.campaignId = campaign?.id as string;
      const made = await DeliveryModel.insertMany(
        Array.from({ length: 70 }, (_, n) => ({
          ...scope,
          personId: new mongoose.Types.ObjectId(),
          name: `P${n}`,
          address: n < 60 ? `p${n}@example.test` : '',
          // Who was never written to says nothing about the addresses
          status: n < 50 ? 'sent' : n < 60 ? 'pending' : 'cancelled',
          problem: null,
        })),
      );
      for (const { id } of made.slice(0, bad)) {
        const tags = { org: world.org.id, delivery: id };
        await tell(about('email.bounced', tags, { bounce: { type: 'Permanent' } }));
      }
      const list = await world.call('get', `${world.base}/campaigns`);
      const pending = status === 'sending' ? 10 : 0;
      expect((list.body as { data: Campaign[] }).data[0]).toMatchObject({ status, counts: { failed: bad, pending } });
    }); // prettier-ignore

    it('changes nothing when it is about something else', async () => {
      const campaignId = await sendIt();
      const tags = sent[0]?.tags;
      const soft = about('email.bounced', tags, { bounce: { type: 'Temporary' } });
      const foreign = about('email.complained', { org: 'a'.repeat(24), delivery: tags?.['delivery'] });
      for (const event of [soft, foreign, about('email.opened', tags), about('email.bounced', undefined)]) {
        expect((await tell(event)).status).toBe(204);
      }
      expect(await deliveries(campaignId)).toMatchObject([{ status: 'sent' }, { status: 'sent' }]);
      expect(await SuppressionModel.countDocuments({ organizationId: world.org.id })).toBe(0);
    }); // prettier-ignore
  });

  it('the assistant tells everybody who is affected, with the new time', async () => {
    const session = world.session.id.slice(-6);
    const NONE = { day: null, start: null, end: null, room: null, status: null, title: null };
    const message = (text: string) => ({
      subject: 'The keynote starts later',
      text,
      sessions: [session],
      reason: 'They have to know',
    });
    const model = scripted(
      [['propose_schedule_changes', { changes: [{ session, shiftMinutes: 30, ...NONE }], reason: 'Late' }]],
      [['propose_message', message('Hello {{name}}, we start at 9:45.')]],
      [['propose_message', message('Hello {{name}}, we start at 9:30 in Hall A.')]],
      'I prepared both.',
    );
    runner = createRunner({ model, logger, dailyTokens: 10_000 });
    const { call } = as(testApp(withEmail, { runner }), 'asha');
    const run = await call('post', `${world.base}/runs`, { text: 'Keynote 30 min late, tell everyone affected' });
    const { id } = run.body as { id: string };
    await call('get', `${world.base}/runs/${id}/events`);
    const told = model.requests.map(({ messages }) => messages.at(-1)?.content ?? '');
    expect(told[2]).toContain('Correct the text. No session starts or ends at 09:45.');
    expect(JSON.parse(told[3] ?? '')).toEqual({
      status: 'waiting for approval, nothing was sent',
      recipients: 1,
      withoutAddress: 0,
      unsubscribed: 0,
    });
    // It never learns an address
    expect(JSON.stringify(model.requests)).not.toContain('@');
    const list = await call('get', `/orgs/${world.org.id}/proposals?status=pending`);
    const kinds = (list.body as { data: Proposal[] }).data.map(({ preview }) => preview.kind);
    expect(kinds).toEqual(['message.send_campaign', 'schedule.apply_changes']);
  }); // prettier-ignore

  it('the assistant does not write to an empty list', async () => {
    const empty = await world.make<Session>(`${world.base}/sessions`, { title: 'Lunch', ...at('12:00', '13:00') });
    const input = { subject: 'x', text: 'y', sessions: [empty.id.slice(-6)], reason: 'z' };
    const model = scripted([['propose_message', input]], 'No.');
    runner = createRunner({ model, logger, dailyTokens: 10_000 });
    const { call } = as(testApp(withEmail, { runner }), 'asha');
    const run = await call('post', `${world.base}/runs`, { text: 'x' });
    await call('get', `${world.base}/runs/${(run.body as { id: string }).id}/events`);
    expect(model.requests[1]?.messages.at(-1)?.content).toContain('There are no people in these sessions.');
  }); // prettier-ignore
});
