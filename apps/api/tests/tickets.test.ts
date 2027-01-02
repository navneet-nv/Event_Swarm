import type {
  Person,
  PublicRegistration,
  Registered,
  Registration,
  Ticket,
  TicketType,
} from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Email, EmailSender, SendResult } from '../src/email/email-sender.ts';
import type { JobSender } from '../src/jobs/job-sender.ts';
import type { JobData } from '../src/jobs/jobs.ts';
import { createLogger } from '../src/lib/logger.ts';
import { suppress } from '../src/modules/messages/suppression.ts';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { lookAfterPlaces } from '../src/modules/tickets/register.ts';
import { createTicketJob } from '../src/modules/tickets/send-ticket.ts';
import {
  RegistrationModel,
  TicketCodeModel,
  TicketTypeModel,
} from '../src/modules/tickets/ticket.models.ts';
import { makeWorld, type World } from './helpers/api.ts';
import { testLinks } from './helpers/links.ts';
import { noJobs, testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
let asked: JobData<'ticket.send'>[] = [];
const jobs = {
  ...noJobs,
  addOrLater: (name: string, data: unknown) => {
    if (name === 'ticket.send') asked.push(data as JobData<'ticket.send'>);
    return Promise.resolve();
  },
} as JobSender;
const withEmail = { RESEND_API_KEY: 'k', EMAIL_FROM: 'events@el.test' };
const [app, appWithEmail] = [testApp({}, { jobs }), testApp(withEmail, { jobs })];
let world: World;
let slug: string;
let using = app;
beforeEach(async () => {
  asked = [];
  using = app;
  world = await makeWorld(app, 'asha');
  slug = await publish();
});
async function publish() {
  const { version } = (await world.call('get', world.base)).body as { version: number };
  const res = await world.call('patch', world.base, { version, status: 'published' });
  return (res.body as { slug: string }).slug;
}
const addType = (changes: object = {}) =>
  world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Visitor', ...changes });
const visit = (method: 'get' | 'post', path: string, body?: object) => {
  const req = request(using)[method](`/api/v1/public${path}`);
  return body ? req.send(body) : req;
};
const register = (type: TicketType, who: string, more: object = {}) =>
  visit('post', `/events/${slug}/registration`, {
    ticketTypeId: type.id,
    name: who,
    email: `${who.toLowerCase().replaceAll(' ', '.')}@example.test`,
    ...more,
  });
const registrations = async (query = '') =>
  ((await world.call('get', `${world.base}/registrations${query}`)).body as { data: Registration[] }).data; // prettier-ignore
const typeNow = async () =>
  ((await world.call('get', `${world.base}/ticket-types`)).body as { data: TicketType[] }).data[0];
const ticket = async (code: string) => (await visit('get', `/tickets/${code}`)).body as Ticket;
/** What the worker does with everything that was asked for until now. */
async function sendAll(answer: SendResult = { kind: 'sent', providerId: 'x' }) {
  const sent: Email[] = [];
  const email: EmailSender = {
    perSecond: 1000,
    send: (message) => (sent.push(message), Promise.resolve(answer)),
  };
  for (const job of asked.splice(0)) await createTicketJob({ email, links: testLinks })(job);
  return sent;
}
const codeIn = (email: Email | undefined) =>
  /\/ticket\/([\w-]{22})\n/.exec(email?.text ?? '')?.[1] ?? '';
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const look = () => lookAfterPlaces(world.org.id, { jobs, hasEmail: true, payments: null, logger });

describe('places', () => {
  it('200 people who want the last 50 at once get exactly 50', async () => {
    const type = await addType({ limit: 50 });
    const all = await Promise.all(Array.from({ length: 200 }, (_, n) => register(type, `Guest ${n}`)));
    const status = (wanted: number) => all.filter((res) => res.status === wanted);
    expect(status(200)).toHaveLength(50);
    expect(status(409)).toHaveLength(150);
    expect(status(409)[0]?.body).toMatchObject({ detail: 'All places are taken.' });
    expect(new Set(status(200).map(({ body }) => (body as Registered).code)).size).toBe(50);
    expect(await typeNow()).toMatchObject({ taken: 50 });
    expect(await RegistrationModel.countDocuments({ organizationId: world.org.id })).toBe(50);
  }, 60_000); // prettier-ignore

  it('one address gets one ticket, however often and fast somebody clicks', async () => {
    const type = await addType();
    const all = await Promise.all(Array.from({ length: 8 }, () => register(type, 'Ben')));
    expect(all.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(all.find(({ status }) => status === 409)?.body).toMatchObject({
      detail: 'There is already a ticket for this address. Ask the organisers if you have lost it.',
    });
    expect(await typeNow()).toMatchObject({ taken: 1 });
  });

  it('are not given out when the ticket is closed, too late, or of another event', async () => {
    const closed = await addType({ isOpen: false });
    const late = await addType({ name: 'Early bird', closesAt: '2026-01-01T00:00:00Z' });
    for (const type of [closed, late]) {
      expect((await register(type, 'Ben')).body).toMatchObject({
        detail: 'This ticket is not given out any more.',
      });
    }
    const other = await makeWorld(app, 'eve');
    const theirs = await other.make<TicketType>(`${other.base}/ticket-types`, { name: 'Visitor' });
    expect((await register(theirs, 'Ben')).status).toBe(404);
    const shown = (await visit('get', `/events/${slug}/registration`)).body as PublicRegistration;
    expect(shown).toEqual({
      ticketTypes: [
        { id: closed.id, name: 'Visitor', description: '', pricePaise: 0, state: 'closed' },
        { id: late.id, name: 'Early bird', description: '', pricePaise: 0, state: 'closed' },
      ],
      questions: [],
      canWait: false,
    });
  });

  it('of an event that is not public are not there', async () => {
    const type = await addType();
    const { version } = (await world.call('get', world.base)).body as { version: number };
    await world.call('patch', world.base, { version, status: 'draft' });
    expect((await register(type, 'Ben')).status).toBe(404);
    expect((await visit('get', `/events/${slug}/registration`)).status).toBe(404);
  });
});

describe('the form', () => {
  const questions = [
    { id: 'food', label: 'What do you eat?', kind: 'choice', options: ['Veg', 'Jain'], isRequired: true },
    { id: 'github', label: 'Your GitHub page', kind: 'text', options: [], isRequired: false },
    { id: 'first', label: 'Is it your first time?', kind: 'yes_no', options: [], isRequired: true },
  ]; // prettier-ignore
  const save = (list: object[]) =>
    world.call('patch', `${world.base}/registration-form`, { questions: list });

  it('asks what the organisers want to know, and keeps the question with the answer', async () => {
    const type = await addType();
    expect((await save(questions)).status).toBe(200);
    const bad = await register(type, 'Ben', { answers: { food: 'Meat' } });
    expect(bad.body).toMatchObject({
      status: 400,
      errors: [
        { path: 'answers.food', message: 'Choose one of the answers' },
        { path: 'answers.first', message: 'Please answer this' },
      ],
    });
    const answers = { food: 'Jain', first: 'yes', unknown: 'x' };
    expect((await register(type, 'Ben', { answers, wantsNews: true })).status).toBe(200);
    // Changed afterwards: what Ben has answered stays what it was
    await save([{ ...questions[0], label: 'Lunch?' }]);
    expect((await registrations())[0]).toMatchObject({
      name: 'Ben',
      ticketType: 'Visitor',
      wantsNews: true,
      answers: [
        { question: 'What do you eat?', answer: 'Jain' },
        { question: 'Is it your first time?', answer: 'yes' },
      ],
    });
    const saved = await RegistrationModel.findOne({ organizationId: world.org.id });
    expect(saved?.consents[0]).toMatchObject({
      wording: 'Tell me about other events of this organisation by email.',
    });
  });

  it.each([
    ['a choice without answers', { ...questions[0], options: ['Veg', 'Veg'] }],
    ['an empty question', { ...questions[1], label: ' ' }],
    ['a kind that we do not know', { ...questions[1], kind: 'file' }],
  ])('refuses %s', async (_label, question) => {
    expect((await save([question])).status).toBe(400);
  });
});

describe('with an email service', () => {
  beforeEach(() => {
    using = appWithEmail;
  });

  it('a place is held until the address is confirmed, and then the link is the ticket', async () => {
    const type = await addType({ limit: 1 });
    const res = await register(type, 'Ben Thomas');
    expect(res.body).toEqual({ status: 'check_email', code: null });
    // Somebody who registers again learns nothing, and gets the email once more
    expect((await register(type, 'Ben Thomas')).body).toEqual(res.body);
    expect(await typeNow()).toMatchObject({ taken: 1 });
    const [email, again] = await sendAll();
    expect(email).toMatchObject({
      to: 'ben.thomas@example.test',
      subject: 'Confirm your place at Demo Fest',
      fromName: 'Org of asha',
    });
    expect(email?.text).toMatch(/^Hello Ben Thomas,\n\nThere is a place for you at Demo Fest\./);
    expect(again?.key).not.toBe(email?.key);
    const code = codeIn(email);
    expect(await ticket(code)).toMatchObject({ status: 'unconfirmed', name: 'Ben Thomas' });
    expect((await registrations())[0]).toMatchObject({ mail: 'sent', personId: null });

    for (const _ of [1, 2]) {
      const confirmed = await visit('post', `/tickets/${code}/confirm`);
      expect(confirmed.body).toMatchObject({
        status: 'confirmed',
        heldUntil: null,
        checkedInAt: null,
        event: { name: 'Demo Fest', slug, timezone: 'Asia/Kolkata' },
      });
      // Whoever sees the ticket of somebody else does not see how to reach them
      expect(JSON.stringify(confirmed.body)).not.toContain('@');
    }
    const [registration] = await registrations();
    const person = await world.call('get', `/orgs/${world.org.id}/people/${registration?.personId ?? ''}`);
    expect(person.body).toMatchObject({ name: 'Ben Thomas', email: 'ben.thomas@example.test' });
  }); // prettier-ignore

  it('somebody who is known already stays one person', async () => {
    const type = await addType();
    await register(type, 'Maya', { email: 'maya-asha@example.test' });
    const [email] = await sendAll();
    await visit('post', `/tickets/${codeIn(email)}/confirm`);
    expect((await registrations())[0]?.personId).toBe(world.speaker.id);
    expect(await PersonModel.countDocuments({ organizationId: world.org.id })).toBe(1);
  });

  it('a place that nobody confirms goes to the one who has waited longest', async () => {
    const type = await addType({ limit: 1 });
    await register(type, 'Ben');
    expect((await register(type, 'Carl')).status).toBe(409);
    for (const name of ['Dora', 'Emil']) {
      expect((await register(type, name, { canWait: true })).body).toEqual({
        status: 'waiting',
        code: null,
      });
    }
    expect(await typeNow()).toMatchObject({ taken: 1, waiting: 2 });
    const [ben, dora] = await sendAll();
    expect(dora?.subject).toBe('You are on the waiting list for Demo Fest');
    await look();
    expect(asked).toEqual([]);

    await RegistrationModel.updateOne({ organizationId: world.org.id, name: 'Ben' }, { heldUntil: new Date(0) }); // prettier-ignore
    expect((await visit('post', `/tickets/${codeIn(ben)}/confirm`)).body).toMatchObject({
      status: 409,
      detail: 'This place is not held for you any more. Please register again.',
    });
    await look();
    expect(await ticket(codeIn(ben))).toMatchObject({ status: 'expired' });
    const offers = await sendAll();
    expect(offers.map(({ to, subject }) => [to, subject])).toEqual([
      ['dora@example.test', 'Confirm your place at Demo Fest'],
    ]);
    expect(await typeNow()).toMatchObject({ taken: 1, waiting: 1 });
    expect((await visit('post', `/tickets/${codeIn(dora)}/confirm`)).status).toBe(200);
  });

  it('nobody can overtake those who wait, also when a place is free for a moment', async () => {
    const type = await addType({ limit: 1 });
    await register(type, 'Ben');
    await register(type, 'Dora', { canWait: true });
    const [ben] = await sendAll();
    await visit('post', `/tickets/${codeIn(ben)}/cancel`);
    expect(await typeNow()).toMatchObject({ taken: 0, waiting: 1 });
    expect((await register(type, 'Carl')).status).toBe(409);
    await look();
    expect((await sendAll()).map(({ to }) => to)).toEqual(['dora@example.test']);
  });

  it('an address that does not exist is not written to, and a busy service is asked again', async () => {
    const type = await addType();
    await register(type, 'Ben');
    const job = asked[0] as JobData<'ticket.send'>;
    await expect(sendAll({ kind: 'later', reason: 'The service is busy.' })).rejects.toThrow(
      'busy',
    );
    asked = [job, job];
    const [first, second] = await sendAll();
    // The service knows the second one again by its key
    expect(first?.key).toBe(second?.key);
    await suppress(world.org.id, 'ben@example.test', 'bounced');
    asked = [job];
    expect(await sendAll()).toEqual([]);
    expect((await registrations())[0]?.mail).toBe('failed');
  });
});

describe('a ticket', () => {
  it('can be given back by its owner, but not after they have come in', async () => {
    const type = await addType({ limit: 1 });
    const { code } = (await register(type, 'Ben')).body as { code: string };
    expect(await ticket(code)).toMatchObject({ status: 'confirmed', ticketType: 'Visitor' });
    expect((await visit('post', `/tickets/${code}/cancel`)).body).toMatchObject({ status: 'cancelled' });
    // Twice gives back one place, and not two
    await visit('post', `/tickets/${code}/cancel`);
    expect(await typeNow()).toMatchObject({ taken: 0 });
    const next = (await register(type, 'Ben')).body as { code: string };
    await RegistrationModel.updateOne({ organizationId: world.org.id, code: next.code }, { checkedInAt: new Date() });
    expect((await visit('post', `/tickets/${next.code}/cancel`)).status).toBe(409);
  }); // prettier-ignore

  it('is found with its code and with nothing else', async () => {
    const type = await addType();
    await register(type, 'Ben');
    const id = (await registrations())[0]?.id ?? '';
    for (const code of [id, 'A'.repeat(22), '%24ne', `${'A'.repeat(21)}.`]) {
      expect((await visit('get', `/tickets/${code}`)).status, code).toBe(404);
    }
  });
});

describe('organisers', () => {
  it('see who comes, find somebody, let more people in, and take a ticket away', async () => {
    const type = await addType({ limit: 1 });
    await register(type, 'Ben');
    const path = `${world.base}/registrations`;
    const added = await world.make<Registration>(path, { ticketTypeId: type.id, name: 'Walk In' });
    expect(added).toMatchObject({ status: 'confirmed', email: null, mail: null });
    await world.make<Registration>(path, { ticketTypeId: type.id, name: 'Another' });
    expect(await typeNow()).toMatchObject({ taken: 3, limit: 1 });
    expect((await registrations()).map(({ name }) => name)).toEqual(['Another', 'Walk In', 'Ben']);
    expect((await registrations('?q=BEN@')).map(({ name }) => name)).toEqual(['Ben']);
    expect((await registrations('?q=.*')).map(({ name }) => name)).toEqual([]);
    const cancel = `/orgs/${world.org.id}/registrations/${added.id}/cancel`;
    for (const _ of [1, 2]) expect((await world.call('post', cancel)).status).toBe(204);
    expect(await typeNow()).toMatchObject({ taken: 2 });
    expect((await registrations('?status=cancelled')).map(({ name }) => name)).toEqual(['Walk In']);
    const again = await world.call('post', path, { ticketTypeId: type.id, name: 'B', email: 'ben@example.test' });
    expect(again.status).toBe(409);
  }); // prettier-ignore

  it('cannot delete a kind of ticket that somebody has', async () => {
    const [used, free] = [await addType(), await addType({ name: 'Press' })];
    expect((await world.call('post', `${world.base}/ticket-types`, { name: 'Press' })).status).toBe(409);
    await register(used, 'Ben');
    const path = `${world.base}/ticket-types`;
    expect((await world.call('delete', `${path}/${used.id}`)).status).toBe(409);
    expect(await typeNow()).toMatchObject({ taken: 1 });
    expect((await world.call('delete', `${path}/${free.id}`)).status).toBe(204);
    const closed = await world.call('patch', `${path}/${used.id}`, { version: used.version, isOpen: false });
    expect(closed.body).toMatchObject({ isOpen: false, version: 2 });
    expect((await world.call('patch', `${path}/${used.id}`, { version: 1, limit: 5 })).status).toBe(409);
  }); // prettier-ignore

  it('lose the tickets together with a deleted event', async () => {
    const other = await makeWorld(app, 'eve');
    const type = await other.make<TicketType>(`${other.base}/ticket-types`, { name: 'Visitor' });
    await other.make(`${other.base}/registrations`, { ticketTypeId: type.id, name: 'Ben' });
    const before = await TicketCodeModel.countDocuments();
    expect((await other.call('delete', other.base)).status).toBe(204);
    expect(await TicketCodeModel.countDocuments()).toBe(before - 1);
    const scope = { organizationId: other.org.id };
    expect(await RegistrationModel.countDocuments(scope)).toBe(0);
    expect(await TicketTypeModel.countDocuments(scope)).toBe(0);
    // People belong to the organisation, and stay
    expect(await PersonModel.countDocuments(scope)).toBe(2);
  });

  it('can send a ticket again only when an email service is connected', async () => {
    const type = await addType();
    await register(type, 'Ben');
    const [registration] = await registrations();
    const path = `/orgs/${world.org.id}/registrations/${registration?.id ?? ''}/send`;
    expect((await world.call('post', path)).status).toBe(503);
  });
});

it('people who registered are people that can be written to', async () => {
  const type = await addType();
  await register(type, 'Ben');
  const [registration] = await registrations();
  const people = await world.call('get', `/orgs/${world.org.id}/people?q=ben`);
  expect((people.body as { data: Person[] }).data).toMatchObject([{ id: registration?.personId }]);
  // And they cannot be deleted while they have a ticket
  const path = `/orgs/${world.org.id}/people/${registration?.personId ?? ''}`;
  expect((await world.call('delete', path)).body).toMatchObject({
    detail: 'Ben has a ticket. Cancel it first.',
  });
  await world.call('post', `/orgs/${world.org.id}/registrations/${registration?.id ?? ''}/cancel`);
  expect((await world.call('delete', path)).status).toBe(204);
});
