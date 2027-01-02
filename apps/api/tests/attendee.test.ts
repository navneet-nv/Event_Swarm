import type {
  Certificate,
  Feedback,
  FeedbackNumbers,
  MadeCertificates,
  MyData,
  MyDay,
  Registration,
  Session,
  TicketType,
} from '@elswarm/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { CertificateModel } from '../src/modules/attendee/attendee.models.ts';
import { toCalendar } from '../src/modules/attendee/calendar.ts';
import { eraseOld } from '../src/modules/attendee/erase.ts';
import { CallModel } from '../src/modules/calls/call.models.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { DeliveryModel } from '../src/modules/messages/campaign.models.ts';
import { TeamModel } from '../src/modules/contest/contest.models.ts';
import { PaymentModel } from '../src/modules/payments/payment.models.ts';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { RunModel } from '../src/modules/runs/run.models.ts';
import { RegistrationModel } from '../src/modules/tickets/ticket.models.ts';
import { addressOf, at, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

describe('a calendar', () => {
  const entry = { id: 'x', title: 'Keynote', startsAt: new Date('2035-03-01T03:30:00Z'), endsAt: new Date('2035-03-01T04:30:00Z'), place: 'Hall A', isCancelled: false }; // prettier-ignore

  it('is what calendar programs expect', () => {
    const text = toCalendar('Demo Fest', [entry], new Date('2027-01-01T10:00:00Z'));
    expect(text.split('\r\n')).toEqual([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EL Swarm//EN', 'X-WR-CALNAME:Demo Fest',
      'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M',
      'BEGIN:VEVENT', 'UID:x@elswarm', 'DTSTAMP:20270101T100000Z', 'DTSTART:20350301T033000Z', 'DTEND:20350301T043000Z',
      'SUMMARY:Keynote', 'LOCATION:Hall A', 'STATUS:CONFIRMED', 'END:VEVENT', 'END:VCALENDAR', '',
    ]);
  }); // prettier-ignore

  it('cannot be broken by a title, and folds long lines between letters', () => {
    const title = `A, B; C\\D\nEND:VEVENT ${'नमस्ते '.repeat(20)}`;
    const text = toCalendar('x', [{ ...entry, title, isCancelled: true }]);
    const lines = text.split('\r\n');
    expect(lines.every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
    expect(lines.filter((line) => line === 'END:VEVENT')).toHaveLength(1);
    const whole = text.replaceAll('\r\n ', '');
    expect(whole).toContain(`SUMMARY:A\\, B\\; C\\\\D\\nEND:VEVENT ${'नमस्ते '.repeat(20)}`);
    expect(whole).toContain('STATUS:CANCELLED');
    expect(whole).not.toContain('�');
  });
});

describe('somebody with a ticket', () => {
  useTestDb();
  const app = testApp();
  let world: World;
  let type: TicketType;
  let ben: Registration;
  const open = (method: 'get' | 'post', path: string, body?: object) => {
    const req = request(addressOf(app))[method](`/api/v1${path}`);
    return body ? req.send(body) : req;
  };
  const mine = (method: 'get' | 'post', path: string, body?: object) =>
    open(method, `/public/tickets/${ben.code}${path}`, body);
  const day = async () => (await mine('get', '/day')).body as MyDay;
  const add = (name: string, email: string | null = null) =>
    world.make<Registration>(`${world.base}/registrations`, { ticketTypeId: type.id, name, email });
  const begin = () =>
    EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { startsAt: new Date(Date.now() - 1000) }); // prettier-ignore
  const comesIn = (one: Registration) =>
    RegistrationModel.updateOne({ organizationId: world.org.id, _id: one.id }, { checkedInAt: new Date() }); // prettier-ignore
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
    const { version } = (await world.call('get', world.base)).body as { version: number };
    await world.call('patch', world.base, { version, status: 'published' });
    type = await world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Visitor' });
    ben = await add('Ben', 'ben@example.test');
  });

  it('chooses sessions, and the calendar follows when one of them moves', async () => {
    const other = await world.make<Session>(`${world.base}/sessions`, { title: 'Git', status: 'published', ...at('11:00', '12:00') }); // prettier-ignore
    await world.make<Session>(`${world.base}/sessions`, { title: 'Secret draft', ...at('13:00', '14:00') }); // prettier-ignore
    const before = await day();
    expect(before.sessions.map(({ title }) => title)).toEqual(['Opening keynote', 'Git']);
    expect(before).toMatchObject({ saved: [], canGiveFeedback: false, feedback: null, certificate: null }); // prettier-ignore
    const path = new URL(before.calendar).pathname.replace('/api/v1', '');
    const calendar = async () => {
      const res = await open('get', path).buffer(true).parse((stream, done) => {
        let text = '';
        stream.on('data', (part: Buffer) => (text += part.toString()));
        stream.on('end', () => done(null, text));
      });
      expect(res.headers['content-type']).toContain('text/calendar');
      return res.body as unknown as string;
    };
    // Everything, until somebody has chosen
    expect((await calendar()).match(/SUMMARY/g)).toHaveLength(2);
    const ids = [other.id, other.id, new Types.ObjectId().toString()];
    expect((await mine('post', '/saved', { sessionIds: ids })).status).toBe(204);
    expect((await day()).saved).toEqual([other.id]);
    const text = await calendar();
    expect(text).toContain('SUMMARY:Git');
    expect(text).not.toContain('keynote');
    expect(text).toContain('DTSTART:20350301T053000Z');
    await world.call('patch', `${world.base}/sessions/${other.id}`, { version: other.version, ...at('15:00', '16:00') }); // prettier-ignore
    expect(await calendar()).toContain('DTSTART:20350301T093000Z');
    expect((await open('get', '/calendar/x.ics')).status).toBe(404);
    // An event that is taken back from the public is not public for people with a ticket either
    await EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { status: 'draft' }); // prettier-ignore
    expect(await day()).toMatchObject({ sessions: [], saved: [] });
  }); // prettier-ignore

  it('says how it was, once and not before it has begun, and nobody sees who', async () => {
    expect((await mine('post', '/feedback', { stars: 5, comment: '' })).status).toBe(409);
    await begin();
    for (const stars of [0, 6, 2.5]) {
      expect((await mine('post', '/feedback', { stars, comment: '' })).status).toBe(400);
    }
    await mine('post', '/feedback', { stars: 2, comment: 'Cold' });
    await mine('post', '/feedback', { stars: 4, comment: 'Warm later' });
    expect(await day()).toMatchObject({ canGiveFeedback: true, feedback: { stars: 4, comment: 'Warm later' } }); // prettier-ignore
    const carl = await add('Carl');
    await open('post', `/public/tickets/${carl.code}/feedback`, { stars: 5, comment: '' });
    const list = (await world.call('get', `${world.base}/feedback`)).body as { data: Feedback[] };
    expect(list.data.map(({ stars, comment }) => [stars, comment])).toEqual([[5, ''], [4, 'Warm later']]); // prettier-ignore
    expect(JSON.stringify(list)).not.toMatch(/Ben|Carl|ben@/);
    expect((await world.call('get', `${world.base}/feedback-numbers`)).body as FeedbackNumbers).toEqual({ answers: 2, byStars: [0, 0, 0, 1, 1], average: 4.5, certificates: 0 }); // prettier-ignore
  });

  it('gets a certificate after coming in, and anybody can check it', async () => {
    await add('Never came');
    await comesIn(ben);
    const make = async () =>
      (await world.call('post', `${world.base}/certificates`, { text: 'took part in' })).body as MadeCertificates; // prettier-ignore
    expect(await make()).toEqual({ made: 1, total: 1, absent: 1 });
    expect(await make()).toEqual({ made: 0, total: 1, absent: 1 });
    const code = (await day()).certificate ?? '';
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
    const check = (one: string) => open('get', `/public/certificates/${one}`);
    expect((await check(code)).body as Certificate).toMatchObject({
      name: 'Ben',
      text: 'took part in',
      event: 'Demo Fest',
      organization: 'Org of asha',
    });
    // It shows nothing that would open the ticket
    expect(JSON.stringify((await check(code)).body)).not.toContain(ben.code);
    for (const wrong of ['AAAAAAAAAAAA', code.toLowerCase(), `${code}A`, 'x']) {
      expect((await check(wrong)).status, wrong).toBe(404);
    }
    // Renamed later: what is on paper stays true
    const { version } = (await world.call('get', world.base)).body as { version: number };
    await world.call('patch', world.base, { version, name: 'Other Fest' });
    expect((await check(code)).body).toMatchObject({ event: 'Demo Fest' });
  });

  describe('asks for their data', () => {
    const personId = async () =>
      (await RegistrationModel.findOne({ organizationId: world.org.id, _id: ben.id }))?.personId;
    /** Ben was written to, called, and has paid. */
    async function leaveTraces() {
      const scope = { organizationId: world.org.id, eventId: world.event.id };
      const person = (await personId()) as Types.ObjectId;
      await DeliveryModel.create([{ organizationId: world.org.id, campaignId: new Types.ObjectId(), personId: person, name: 'Ben', address: 'ben@example.test', status: 'sent', doneAt: new Date() }]); // prettier-ignore
      const [call] = await CallModel.create([{ ...scope, listId: new Types.ObjectId(), personId: person, name: 'Ben', phone: '+919876543210', status: 'done', result: 'yes', note: 'Ben comes by bus.', changedAt: new Date() }]); // prettier-ignore
      await RunModel.create([{ ...scope, audience: 'callee', conversationId: call?._id as Types.ObjectId, by: call?._id as Types.ObjectId, channel: 'voice', text: 'This is Ben', promptVersion: 'x', model: 'x', touchedAt: new Date() }]); // prettier-ignore
      await PaymentModel.create([{ ...scope, registrationId: ben.id, orderId: 'order_1', amountPaise: 29_900, status: 'paid', paymentId: 'pay_1', paidAt: new Date(), checkedAt: new Date() }]); // prettier-ignore
      const answers = [{ question: 'What do you eat?', answer: 'Nuts make me ill' }];
      await RegistrationModel.updateOne({ organizationId: world.org.id, _id: ben.id }, { answers });
      await begin();
      await comesIn(ben);
      await mine('post', '/feedback', { stars: 4, comment: 'I am Ben' });
      await world.call('post', `${world.base}/certificates`, { text: 'took part in' });
    }
    /** Every place in the database, as text. */
    async function everything() {
      const { db } = RegistrationModel;
      const names = (await db.listCollections()).map(({ name }) => name);
      const all = await Promise.all(names.map((name) => db.collection(name).find({}).toArray()));
      return JSON.stringify(all);
    }

    it('and reads all of it', async () => {
      await leaveTraces();
      const data = (await mine('get', '/data')).body as MyData;
      expect(data).toMatchObject({
        event: 'Demo Fest',
        organization: 'Org of asha',
        registration: { name: 'Ben', email: 'ben@example.test', feedback: { comment: 'I am Ben' } },
        payments: [{ rupees: 299, status: 'paid' }],
        messages: [{ to: 'ben@example.test', status: 'sent' }],
        calls: [{ to: '+919876543210', result: 'yes', note: 'Ben comes by bus.' }],
      });
    });

    it('and has it deleted: a search finds nothing but the payment', async () => {
      await leaveTraces();
      const carl = await add('Carl', 'carl@example.test');
      expect(await everything()).toMatch(/Nuts make me ill/);
      expect((await mine('post', '/erase')).status).toBe(204);
      const left = await everything();
      expect(left).not.toMatch(/\bBen\b|ben@|9876543210|by bus|nuts/i);
      // Others are not touched, and the numbers still add up
      expect(left).toContain('carl@example.test');
      expect(await PaymentModel.countDocuments({ organizationId: world.org.id })).toBe(1);
      expect(await RegistrationModel.countDocuments({ organizationId: world.org.id })).toBe(2);
      expect((await mine('get', '')).body).toMatchObject({ status: 'cancelled', name: 'Deleted' });
      expect((await mine('get', '/day')).status).toBe(404);
      const types = await world.call('get', `${world.base}/ticket-types`);
      expect(types.body).toMatchObject({ data: [{ taken: 1 }] });
      expect(
        await PersonModel.exists({ organizationId: world.org.id, name: 'Carl' }),
      ).not.toBeNull();
      expect(carl.code).not.toBe(ben.code);
      // Twice changes nothing more
      expect((await mine('post', '/erase')).status).toBe(204);
    });

    it('also when nobody is left in two teams that have handed something in', async () => {
      const carl = await add('Carl', 'carl@example.test');
      const scope = { organizationId: world.org.id, eventId: world.event.id };
      const project = { title: 'A', description: 'B', repoUrl: 'https://example.com', demoUrl: '', track: '' }; // prettier-ignore
      await TeamModel.init();
      for (const [name, one] of Object.entries({ Bots: ben, Wires: carl })) {
        await TeamModel.collection.insertOne({
          organizationId: new Types.ObjectId(scope.organizationId),
          eventId: new Types.ObjectId(scope.eventId),
          name,
          joinCode: name,
          members: [new Types.ObjectId(one.id)],
          draft: project,
          project,
        });
      }
      for (const { code } of [ben, carl]) {
        expect((await open('post', `/public/tickets/${code}/erase`)).status).toBe(204);
      }
      expect(await everything()).not.toMatch(/ben@|carl@/);
      // What they have built stays with its name, for the results
      expect(await TeamModel.countDocuments(scope)).toBe(2);
    });

    it('but a speaker stays in the schedule of the organisers', async () => {
      const maya = await add('Maya', 'maya-asha@example.test');
      await open('post', `/public/tickets/${maya.code}/erase`);
      expect(await PersonModel.exists({ organizationId: world.org.id, _id: world.speaker.id })).not.toBeNull(); // prettier-ignore
      expect((await RegistrationModel.findOne({ organizationId: world.org.id, _id: maya.id }))?.name).toBe('Deleted'); // prettier-ignore
    });

    it('and everybody is forgotten a year after the event, without asking', async () => {
      await leaveTraces();
      const ends = new Date();
      await EventModel.updateOne({ organizationId: world.org.id, _id: world.event.id }, { startsAt: new Date(+ends - 1000), endsAt: ends }); // prettier-ignore
      const after = (days: number) => new Date(+ends + days * 24 * 60 * 60 * 1000);
      expect(await eraseOld(world.org.id, after(364))).toBe(0);
      expect(await eraseOld(world.org.id, after(366))).toBe(1);
      expect(await eraseOld(world.org.id, after(366))).toBe(0);
      expect(await everything()).not.toMatch(/\bBen\b|ben@|9876543210/);
      expect(await CertificateModel.countDocuments()).toBe(0);
    });
  });
});
