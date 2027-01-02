import { formatPaise, type PayOrder, type Preview, type RefundTicket } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import type { PaymentNews, PaymentProvider, ProviderPayment } from '../../payments/provider.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import { findById as findOrganization } from '../organizations/organization.repo.ts';
import type { RegistrationDoc } from '../tickets/ticket.models.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import { endRegistration, personFor } from '../tickets/places.ts';
import type { PaymentDoc } from './payment.models.ts';
import * as payments from './payment.repo.ts';

const MINUTE_MS = 60_000;

/** What can happen after a payment, besides what is saved. */
type Afterwards =
  | { send: 'ticket' | 'refund'; registrationId: string }
  | { refundId: string; registrationId: string };
export type Using = {
  provider: PaymentProvider;
  jobs: Pick<JobSender, 'addOrLater'>;
  logger: Logger;
};

// Paying -----------------------------------------------------------------------------------------

/**
 * What the browser needs to open the payment form. The amount comes from the registration, where it was
 * written down when the place was taken, and never from the browser.
 */
export async function openOrder(code: string, provider: PaymentProvider): Promise<PayOrder> {
  const doc = await tickets.findByCode(code);
  if (!doc) throw notFound('There is no such ticket.');
  if (doc.status !== 'unpaid' || !doc.heldUntil || doc.heldUntil <= new Date()) {
    throw conflict('not-held', 'There is nothing to pay for this ticket any more.');
  }
  const organizationId = doc.organizationId.toString();
  const registrationId = doc._id.toString();
  const scope = { organizationId, eventId: doc.eventId.toString() };
  const [organization, event, before] = await Promise.all([
    findOrganization(organizationId),
    events.findEvent(organizationId, scope.eventId),
    payments.listFor(organizationId, [registrationId]),
  ]);
  if (!organization || !event) throw notFound('There is no such ticket.');
  // Somebody who closes the form and opens it again pays the same order
  let orderId = before.find(({ status }) => status === 'open')?.orderId;
  if (!orderId) {
    const receipt = `${registrationId}.${before.length + 1}.${Date.now() % 1_000_000}`;
    const created = await provider.createOrder({ amountPaise: doc.pricePaise, receipt });
    await inTransaction(async (session) => {
      const values = { ...scope, registrationId, orderId: created, amountPaise: doc.pricePaise };
      await payments.insert(values, session);
      await payments.setOwner(created, organizationId, session);
    });
    orderId = created;
  }
  return {
    provider: provider.name,
    keyId: provider.keyId,
    orderId,
    amountPaise: doc.pricePaise,
    description: `Ticket for ${event.name}`,
    organization: organization.name,
    name: doc.name,
    email: doc.email,
    until: doc.heldUntil.toISOString(),
  };
}

/** Gives the place to whoever has paid. False when it is gone, or was paid for already. */
async function securePlace(doc: RegistrationDoc, session: ClientSession): Promise<boolean> {
  const scope = { organizationId: doc.organizationId.toString(), eventId: doc.eventId.toString() };
  if (doc.status === 'expired') {
    // The money was quicker than the next person, or nobody else came
    const other = doc.email && (await tickets.findLiveByEmail(scope, doc.email, session));
    if (other) return false;
    if (!(await tickets.takePlace(scope, doc.ticketTypeId.toString(), session))) return false;
  } else if (doc.status !== 'unpaid') return false;
  const personId = await personFor(scope.organizationId, doc, session);
  const changes = { status: 'confirmed', heldUntil: null, personId } as const;
  return (await tickets.move(doc, doc.status, changes, session)) !== null;
}

/**
 * Decides what a payment means. Safe to call with the same one again and in any order: news from the
 * service can come late, twice or never, and we also ask by ourselves.
 */
export async function takePayment(payment: ProviderPayment, using: Using): Promise<void> {
  if (!payment.isCaptured) return;
  const { logger, jobs } = using;
  const organizationId = await payments.ownerOf(payment.orderId);
  if (!organizationId) {
    logger.warn({ orderId: payment.orderId }, 'money for an order that we do not know');
    return;
  }
  const next = await inTransaction(async (session): Promise<Afterwards[]> => {
    const order = await payments.findByOrder(organizationId, payment.orderId, session);
    if (!order) throw new Error(`The order ${payment.orderId} has an owner and no payment`);
    if (order.status !== 'open' && order.paymentId === payment.id) return [];
    if (order.status !== 'open') return returnMoney(order, payment, 'paid_twice', session);

    const settle = (status: PaymentDoc['status']) =>
      payments.settle(order, { status, paymentId: payment.id, paidAt: new Date() }, session);
    const note = (action: string) =>
      audit.append(
        {
          organizationId,
          actor: 'system',
          action,
          subjectId: order.registrationId.toString(),
          details: { amountPaise: payment.amountPaise, paymentId: payment.id },
        },
        session,
      );
    if (payment.amountPaise !== order.amountPaise || payment.currency !== 'INR') {
      await settle('wrong_amount');
      await note('payment.wrong-amount');
      return [];
    }
    const registrationId = order.registrationId.toString();
    const doc = await tickets.find(organizationId, registrationId, session);
    if (doc && (await securePlace(doc, session))) {
      await settle('paid');
      await note('payment.received');
      return [{ send: 'ticket', registrationId }];
    }
    await settle('returning');
    const reason = doc?.status === 'confirmed' ? 'paid_twice' : 'too_late';
    return returnMoney(order, payment, reason, session);
  });
  for (const step of next) {
    await ('refundId' in step
      ? jobs.addOrLater('payment.refund', { organizationId, refundId: step.refundId })
      : jobs.addOrLater('ticket.send', {
          organizationId,
          registrationId: step.registrationId,
          at: Date.now(),
          about: step.send,
        }));
  }
}

/** Money that we should not have goes back without anybody asking for it. Once for each payment. */
async function returnMoney(
  order: PaymentDoc,
  payment: ProviderPayment,
  reason: 'too_late' | 'paid_twice',
  session: ClientSession,
): Promise<Afterwards[]> {
  const organizationId = order.organizationId.toString();
  const registrationId = order.registrationId.toString();
  if (await payments.hasAutomaticRefund(organizationId, payment.id, session)) return [];
  const refundId = await payments.insertRefund(
    {
      organizationId,
      eventId: order.eventId.toString(),
      registrationId,
      paymentId: payment.id,
      amountPaise: payment.amountPaise,
      reason,
    },
    session,
  );
  const details = { amountPaise: payment.amountPaise, reason };
  const action = 'refund.automatic';
  await audit.append(
    { organizationId, actor: 'system', action, subjectId: registrationId, details },
    session,
  );
  return [
    { refundId, registrationId },
    { send: 'refund', registrationId },
  ];
}

/** Asks the service what has become of an order. */
async function checkOrder(order: PaymentDoc, using: Using): Promise<void> {
  for (const payment of await using.provider.listPayments(order.orderId)) {
    await takePayment(payment, using);
  }
  await payments.noteChecked(order);
}
/** When somebody comes back from the payment form, and before a place is given to somebody else. */
export async function checkRegistration(
  { organizationId, _id }: Pick<RegistrationDoc, '_id' | 'organizationId'>,
  using: Using,
): Promise<void> {
  const all = await payments.listFor(organizationId.toString(), [_id.toString()]);
  for (const order of all.filter(({ status }) => status === 'open')) await checkOrder(order, using);
}

/** For news that never came. Orders of the last day are asked about every ten minutes. */
export async function checkOpenOrders(organizationId: string, using: Using): Promise<void> {
  const open = await payments.listUnchecked(organizationId, {
    createdAfter: new Date(Date.now() - 24 * 60 * MINUTE_MS),
    checkedBefore: new Date(Date.now() - 10 * MINUTE_MS),
  });
  for (const order of open) await checkOrder(order, using);
}

export async function takeNews(news: PaymentNews, using: Using): Promise<void> {
  if (news.type === 'payment') {
    await takePayment(news.payment, using);
    return;
  }
  const organizationId = await payments.ownerOf(news.refundId);
  if (organizationId) await payments.noteRefund(organizationId, news.refundId, news.status);
}

// Giving money back ------------------------------------------------------------------------------

/** What was paid for a registration, and what of it has gone back or is on its way. */
export async function moneyOf(
  organizationId: string,
  registrationIds: string[],
  session: ClientSession | null = null,
): Promise<Map<string, { paid: PaymentDoc | null; paidPaise: number; refundedPaise: number }>> {
  const [paid, refunds] = await Promise.all([
    payments.listFor(organizationId, registrationIds, session),
    payments.listRefundsFor(organizationId, registrationIds, session),
  ]);
  return new Map(
    registrationIds.map((id) => {
      const one = paid.find(
        ({ registrationId, status }) => registrationId.equals(id) && status === 'paid',
      );
      const back = refunds.filter(
        ({ registrationId, reason, status }) =>
          registrationId.equals(id) && reason === 'approved' && status !== 'failed',
      );
      const refundedPaise = back.reduce((sum, { amountPaise }) => sum + amountPaise, 0);
      return [id, { paid: one ?? null, paidPaise: one?.amountPaise ?? 0, refundedPaise }];
    }),
  );
}

/** Throws when more would go back than was paid. */
async function requireRefundable(
  org: OrgContext,
  eventId: string,
  { registrationId, amountPaise }: RefundTicket,
  session: ClientSession | null = null,
) {
  const doc = await tickets.find(org.id, registrationId, session);
  if (!doc?.eventId.equals(eventId)) throw notFound();
  const money = (await moneyOf(org.id, [registrationId], session)).get(registrationId);
  if (!money?.paid) throw badRequest('Nothing was paid for this ticket.');
  const left = money.paidPaise - money.refundedPaise;
  if (amountPaise > left) {
    throw badRequest(
      left === 0
        ? 'All of it was given back already.'
        : `At most ${formatPaise(left)} can be given back.`,
    );
  }
  return { doc, ...money, paid: money.paid };
}

export async function previewRefund(
  org: OrgContext,
  eventId: string,
  action: RefundTicket,
): Promise<Extract<Preview, { kind: 'payment.refund' }>> {
  const { doc, paidPaise, refundedPaise } = await requireRefundable(org, eventId, action);
  const type = await tickets.findType(
    { organizationId: org.id, eventId },
    doc.ticketTypeId.toString(),
  );
  return {
    kind: action.kind,
    name: doc.name,
    ticket: type?.name ?? '',
    paidPaise,
    refundedPaise,
    amountPaise: action.amountPaise,
    cancelTicket: action.cancelTicket,
  };
}

/** Writes the refund down. The service is asked by the job payment.refund. */
export async function createRefund(
  org: OrgContext,
  eventId: string,
  action: RefundTicket,
  session: ClientSession,
): Promise<string> {
  const { registrationId, amountPaise, cancelTicket } = action;
  // Two approvals at once wait for each other here, so that they cannot give back more than was paid
  await tickets.lock(org.id, registrationId, session);
  const { doc, paid } = await requireRefundable(org, eventId, action, session);
  const refundId = await payments.insertRefund(
    {
      organizationId: org.id,
      eventId,
      registrationId,
      paymentId: paid.paymentId ?? '',
      amountPaise,
      reason: 'approved',
    },
    session,
  );
  if (cancelTicket) await endRegistration(doc, 'cancelled', session);
  await audit.record(org, 'refund.approved', registrationId, session, {
    amountPaise,
    cancelTicket,
  });
  return refundId;
}
