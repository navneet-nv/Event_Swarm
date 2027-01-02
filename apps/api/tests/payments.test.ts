import {
  formatPaise,
  parseRupees,
  type PayOrder,
  type Proposal,
  type Registered,
  type Registration,
  type Ticket,
  type TicketType,
} from '@elswarm/shared';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Email } from '../src/email/email-sender.ts';
import type { JobSender } from '../src/jobs/job-sender.ts';
import type { JobData } from '../src/jobs/jobs.ts';
import { createLogger } from '../src/lib/logger.ts';
import { carryOut } from '../src/modules/approvals/carry-out.ts';
import { PaymentModel, RefundModel } from '../src/modules/payments/payment.models.ts';
import { checkOpenOrders } from '../src/modules/payments/payment.service.ts';
import { createRefundJob } from '../src/modules/payments/refund.ts';
import { lookAfterPlaces } from '../src/modules/tickets/register.ts';
import { createTicketJob } from '../src/modules/tickets/send-ticket.ts';
import { RegistrationModel } from '../src/modules/tickets/ticket.models.ts';
import { isSigned } from '../src/payments/razorpay.ts';
import { as, join, makeWorld, type World } from './helpers/api.ts';
import { testLinks } from './helpers/links.ts';
import { startStandInPayments } from './helpers/stand-in-payments.ts';
import { noJobs, testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('money', () => {
  it.each([
    ['299', 29_900],
    ['₹1,299.50', 129_950],
    ['19.99', 1999],
    ['0.1', 10],
    ['', null],
    ['-5', null],
    ['1.234', null],
    ['abc', null],
    ['1e5', null],
  ])('%s rupees are %s paise', (typed, paise) => {
    expect(parseRupees(typed)).toBe(paise);
  });

  it('is shown as people in India write it', () => {
    expect([29_900, 129_950, 12_345_600, 0].map(formatPaise)).toEqual(['₹299', '₹1,299.50', '₹1,23,456', '₹0']); // prettier-ignore
  });
});

it('a signature is checked as the payment service documents it', () => {
  // The example for the payment form on razorpay.com/docs, which is made in the same way
  const secret = 'EnLs21M47BllR3X8PSFtjtbd';
  const body = 'order_IEIaMR65cu6nz3|pay_IH4NVgf4Dreq1l';
  const signature = '0d4e745a1838664ad6c9c9902212a32d627d68e917290b0ad5f08ff4561bc50f';
  expect(isSigned(secret, body, signature)).toBe(true);
  expect(isSigned(secret, `${body} `, signature)).toBe(false);
  expect(isSigned('other', body, signature)).toBe(false);
  expect(isSigned(secret, body, undefined)).toBe(false);
  expect(isSigned(secret, body, signature.slice(0, 20))).toBe(false);
});

describe('paying for a ticket', () => {
  useTestDb();
  let service: Awaited<ReturnType<typeof startStandInPayments>>;
  let asked: [name: string, data: unknown][];
  let app: Express;
  let world: World;
  let slug: string;
  let type: TicketType;
  const jobs = {
    ...noJobs,
    addOrLater: (name: string, data: unknown) => (asked.push([name, data]), Promise.resolve()),
  } as JobSender;
  beforeEach(async () => {
    service = await startStandInPayments();
    asked = [];
    const withEmail = { RESEND_API_KEY: 'k', EMAIL_FROM: 'events@el.test' };
    app = testApp(withEmail, { jobs, payments: service.provider });
    world = await makeWorld(app, 'asha');
    const { version } = (await world.call('get', world.base)).body as { version: number };
    const res = await world.call('patch', world.base, { version, status: 'published' });
    ({ slug } = res.body as { slug: string });
    type = await world.make<TicketType>(`${world.base}/ticket-types`, {
      name: 'Visitor',
      limit: 1,
      pricePaise: 29_900,
    });
  });
  afterEach(() => service.close());

  const using = () => ({ jobs, hasEmail: true, payments: service.provider, logger });
  const visit = (method: 'get' | 'post', path: string, body?: object) => {
    const req = request(app)[method](`/api/v1/public${path}`);
    return body ? req.send(body) : req;
  };
  const register = async (name: string, more: object = {}) => {
    const email = `${name.toLowerCase()}@example.test`;
    const body = { ticketTypeId: type.id, name, email, ...more };
    return (await visit('post', `/events/${slug}/registration`, body)).body as Registered;
  };
  const begin = async (name = 'Ben') => {
    const { code } = await register(name);
    const order = (await visit('post', `/tickets/${code}/pay`)).body as PayOrder;
    return { code: code ?? '', order };
  };
  const ticket = async (code: string) => (await visit('get', `/tickets/${code}`)).body as Ticket;
  const tell = ({ body, signature }: { body: string; signature: string }) =>
    request(app)
      .post('/api/v1/webhooks/razorpay')
      .set('x-razorpay-signature', signature)
      .type('json')
      .send(body);
  const expire = () =>
    RegistrationModel.updateMany({ organizationId: world.org.id, status: 'unpaid' }, { heldUntil: new Date(0) }); // prettier-ignore
  /** Does the work that was asked for. Returns the emails. */
  async function work(): Promise<Email[]> {
    const sent: Email[] = [];
    const email = {
      perSecond: 1000,
      send: (message: Email) => (sent.push(message), Promise.resolve({ kind: 'sent', providerId: 'x' } as const)),
    }; // prettier-ignore
    for (const [name, data] of asked.splice(0)) {
      if (name === 'payment.refund') await createRefundJob(service.provider)(data as JobData<'payment.refund'>); // prettier-ignore
      if (name === 'ticket.send') await createTicketJob({ email, links: testLinks })(data as JobData<'ticket.send'>); // prettier-ignore
    }
    return sent;
  }
  const registration = async (name = 'Ben') =>
    ((await world.call('get', `${world.base}/registrations?q=${name}`)).body as { data: Registration[] }).data[0]; // prettier-ignore

  it('holds the place, takes the price from our side, and gives the ticket when the money is there', async () => {
    const offer = await visit('get', `/events/${slug}/registration`);
    expect(offer.body).toMatchObject({ ticketTypes: [{ pricePaise: 29_900, state: 'free' }] });
    const { code, status } = await register('Ben');
    expect(status).toBe('pay');
    expect(await ticket(code ?? '')).toMatchObject({ status: 'unpaid', pricePaise: 29_900 });
    const order = (await visit('post', `/tickets/${code}/pay`, { amountPaise: 100 })).body as PayOrder;
    expect(order).toMatchObject({
      provider: 'razorpay',
      keyId: 'rzp_test_1',
      amountPaise: 29_900,
      description: 'Ticket for Demo Fest',
      organization: 'Org of asha',
      name: 'Ben',
      email: 'ben@example.test',
    });
    expect(JSON.stringify(order)).not.toContain('secret');
    // Closed and opened again: the same order
    expect((await visit('post', `/tickets/${code}/pay`)).body).toMatchObject({ orderId: order.orderId });
    expect(service.orders).toMatchObject([{ amount: 29_900 }]);
    // Nobody can skip the paying
    expect((await visit('post', `/tickets/${code}/confirm`)).body).toMatchObject({
      status: 409,
      detail: 'This ticket has to be paid first.',
    });

    const payment = service.pay(order.orderId);
    expect((await tell(service.news('payment.captured', { payment }))).status).toBe(204);
    expect(await ticket(code ?? '')).toMatchObject({ status: 'confirmed', heldUntil: null });
    const [email] = await work();
    expect(email).toMatchObject({ to: 'ben@example.test', subject: 'Your ticket for Demo Fest' });
    expect(await registration()).toMatchObject({ paidPaise: 29_900, refundedPaise: 0, status: 'confirmed' });
  }); // prettier-ignore

  it('news can come five times, before the browser, and in any order', async () => {
    const { code, order } = await begin();
    const payment = service.pay(order.orderId);
    await Promise.all(
      ['payment.captured', 'order.paid', 'payment.captured', 'order.paid', 'payment.captured'].map(
        (event) => tell(service.news(event, { payment })),
      ),
    );
    expect((await visit('post', `/tickets/${code}/check`)).body).toMatchObject({ status: 'confirmed' }); // prettier-ignore
    expect(asked.filter(([name]) => name === 'ticket.send')).toHaveLength(1);
    expect(asked.filter(([name]) => name === 'payment.refund')).toEqual([]);
  });

  it('works when the news never comes: we ask, and a browser alone is not believed', async () => {
    const { code, order } = await begin();
    service.pay(order.orderId, { status: 'failed' });
    service.pay(order.orderId, { status: 'authorized' });
    expect((await visit('post', `/tickets/${code}/check`)).body).toMatchObject({
      status: 'unpaid',
    });
    service.pay(order.orderId);
    // Nobody comes back to the page either. Housekeeping finds it.
    await PaymentModel.updateMany({ organizationId: world.org.id }, { checkedAt: new Date(0) });
    await checkOpenOrders(world.org.id, { provider: service.provider, jobs, logger });
    expect(await ticket(code)).toMatchObject({ status: 'confirmed' });
  });

  it('is not fooled by a wrong signature or by another amount', async () => {
    const { code, order } = await begin();
    const payment = service.pay(order.orderId, { amount: 100 });
    const news = service.news('payment.captured', { payment });
    expect((await tell({ ...news, signature: '0'.repeat(64) })).status).toBe(403);
    expect(await PaymentModel.findOne({ organizationId: world.org.id })).toMatchObject({ status: 'open' }); // prettier-ignore
    expect((await tell(news)).status).toBe(204);
    expect(await ticket(code)).toMatchObject({ status: 'unpaid' });
    expect(await PaymentModel.findOne({ organizationId: world.org.id })).toMatchObject({ status: 'wrong_amount' }); // prettier-ignore
    const audit = await world.call('get', `/orgs/${world.org.id}/audit?limit=5`);
    expect(JSON.stringify(audit.body)).toContain('payment.wrong-amount');
  });

  it('a place that nobody pays for is free again, but not before we have asked', async () => {
    const paid = await begin('Ben');
    await register('Carl', { canWait: true });
    service.pay(paid.order.orderId);
    await expire();
    service.setDown(true);
    await lookAfterPlaces(world.org.id, using());
    // We could not ask, so the place is not given to anybody else
    expect(await ticket(paid.code)).toMatchObject({ status: 'unpaid' });
    service.setDown(false);
    await lookAfterPlaces(world.org.id, using());
    expect(await ticket(paid.code)).toMatchObject({ status: 'confirmed' });

    await visit('post', `/tickets/${paid.code}/cancel`);
    await lookAfterPlaces(world.org.id, using());
    const offer = (await work()).find(({ to, subject }) => to === 'carl@example.test' && subject.startsWith('Pay')); // prettier-ignore
    expect(offer?.text).toContain('It costs ₹299 and is held for you until');
    await expire();
    await lookAfterPlaces(world.org.id, using());
    const types = await world.call('get', `${world.base}/ticket-types`);
    expect(types.body).toMatchObject({ data: [{ taken: 0, waiting: 0 }] });
  });

  it('money that comes too late gets the place if it is still free, and goes back if not', async () => {
    const early = await begin('Ben');
    await expire();
    await lookAfterPlaces(world.org.id, using());
    expect(await ticket(early.code)).toMatchObject({ status: 'expired' });
    await tell(service.news('payment.captured', { payment: service.pay(early.order.orderId) }));
    expect(await ticket(early.code)).toMatchObject({ status: 'confirmed' });
    await visit('post', `/tickets/${early.code}/cancel`);
    await work();

    const late = await begin('Carl');
    await expire();
    await lookAfterPlaces(world.org.id, using());
    await begin('Dora');
    const payment = service.pay(late.order.orderId);
    for (const _ of [1, 2]) await tell(service.news('payment.captured', { payment }));
    expect(await ticket(late.code)).toMatchObject({ status: 'expired' });
    const emails = await work();
    expect(service.refunds).toMatchObject([{ payment_id: payment.id, amount: 29_900 }]);
    expect(emails.map(({ to, subject }) => [to, subject])).toEqual([
      ['carl@example.test', 'Your money for Demo Fest is on its way back'],
    ]);
  });

  it('whoever pays twice gets the second payment back', async () => {
    const { code, order } = await begin();
    const [first, second] = [service.pay(order.orderId), service.pay(order.orderId)];
    await tell(service.news('payment.captured', { payment: first }));
    await tell(service.news('payment.captured', { payment: second }));
    await tell(service.news('order.paid', { payment: first }));
    await work();
    expect(service.refunds).toMatchObject([{ payment_id: second.id }]);
    expect(await ticket(code)).toMatchObject({ status: 'confirmed' });
  });

  it('is not possible without a payment service, and the price stays as it was', async () => {
    const { code } = await begin();
    await world.call('patch', `${world.base}/ticket-types/${type.id}`, { version: 1, pricePaise: 99_900 }); // prettier-ignore
    expect(await ticket(code)).toMatchObject({ pricePaise: 29_900 });
    const without = request(testApp()).get(`/api/v1/public/events/${slug}/registration`);
    expect((await without).body).toMatchObject({ ticketTypes: [{ state: 'closed' }] });
    for (const pricePaise of [50, -100, 1.5]) {
      const res = await world.call('post', `${world.base}/ticket-types`, { name: 'X', pricePaise });
      expect(res.status, String(pricePaise)).toBe(400);
    }
  });

  describe('giving money back', () => {
    let code: string;
    let id: string;
    beforeEach(async () => {
      const begun = await begin();
      ({ code } = begun);
      await tell(service.news('payment.captured', { payment: service.pay(begun.order.orderId) }));
      await work();
      id = (await registration())?.id ?? '';
    });
    const proposals = () => `/orgs/${world.org.id}/proposals`;
    const propose = (amountPaise: number, cancelTicket = false) =>
      world.call('post', proposals(), {
        eventId: world.event.id,
        reason: 'They are ill',
        action: { kind: 'payment.refund', registrationId: id, amountPaise, cancelTicket },
      });
    const approve = async ({ id: proposalId, hash }: Proposal, user = 'asha') =>
      as(app, user).call('post', `${proposals()}/${proposalId}/approve`, { hash });

    it('needs somebody who may decide about money, and sends it once', async () => {
      const proposal = (await propose(29_900, true)).body as Proposal;
      expect(proposal.preview).toEqual({
        kind: 'payment.refund',
        name: 'Ben',
        ticket: 'Visitor',
        paidPaise: 29_900,
        refundedPaise: 0,
        amountPaise: 29_900,
        cancelTicket: true,
      });
      await join(app, world, 'olga', 'organizer');
      await join(app, world, 'finn', 'finance');
      expect((await approve(proposal, 'olga')).status).toBe(403);
      expect((await approve(proposal, 'finn')).status).toBe(200);
      expect(service.refunds).toEqual([]);
      for (const _ of [1, 2]) await carryOut(world.org.id, proposal.id, jobs);
      await work();
      expect(service.refunds).toMatchObject([{ amount: 29_900 }]);
      expect(await ticket(code)).toMatchObject({ status: 'cancelled' });
      expect(await registration()).toMatchObject({ refundedPaise: 29_900 });
      // The bank has done its part
      const [refund] = service.refunds;
      await tell(service.news('refund.processed', { refund: { ...refund, status: 'processed' } }));
      await tell(service.news('refund.failed', { refund: { ...refund, status: 'failed' } }));
      expect(await RefundModel.findOne({ organizationId: world.org.id })).toMatchObject({ status: 'processed' }); // prettier-ignore
    });

    it('can be done in parts, and never more than was paid, also by two people at once', async () => {
      const [a, b] = [(await propose(20_000)).body, (await propose(20_000)).body] as [Proposal, Proposal]; // prettier-ignore
      await approve(a);
      await approve(b);
      const ends = await Promise.all([a, b].map((one) => carryOut(world.org.id, one.id, jobs)));
      expect(ends.toSorted()).toEqual(['done', 'failed']);
      await work();
      expect(service.refunds).toMatchObject([{ amount: 20_000 }]);
      expect((await propose(10_000)).body).toMatchObject({
        status: 400,
        detail: 'At most ₹99 can be given back.',
      });
      expect((await propose(9900)).status).toBe(201);
      // The ticket is still good
      expect(await ticket(code)).toMatchObject({ status: 'confirmed' });
    });

    it('a broken line does not send it twice, and a refusal is shown', async () => {
      const proposal = (await propose(10_000)).body as Proposal;
      await approve(proposal);
      await carryOut(world.org.id, proposal.id, jobs);
      const job = asked.find(([name]) => name === 'payment.refund')?.[1] as JobData<'payment.refund'>;
      service.setDown(true);
      await expect(createRefundJob(service.provider)(job)).rejects.toThrow();
      service.setDown(false);
      // They did it, and we died before we could write that down
      await service.provider.refund({ paymentId: service.payments[0]?.id ?? '', amountPaise: 10_000, key: job.refundId });
      await createRefundJob(service.provider)(job);
      expect(service.refunds).toHaveLength(1);

      const other = (await propose(5000)).body as Proposal;
      await approve(other);
      service.refuseWith('Refunds cannot be created on your account.');
      await carryOut(world.org.id, other.id, jobs);
      asked = asked.filter(([, data]) => (data as JobData<'payment.refund'>).refundId !== job.refundId);
      await work();
      expect(await RefundModel.findOne({ organizationId: world.org.id, amountPaise: 5000 })).toMatchObject({
        status: 'failed',
        problem: 'The payment service refused: Refunds cannot be created on your account.',
      });
      // What failed did not go back, so it can be tried again
      expect(await registration()).toMatchObject({ refundedPaise: 10_000 });
    }); // prettier-ignore
  });
});
