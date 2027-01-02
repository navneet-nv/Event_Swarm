import {
  checkAnswers,
  NEWS_CONSENT,
  type PublicRegistration,
  type Register,
  type Registered,
  type Ticket,
} from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import type { PaymentProvider } from '../../payments/provider.ts';
import { checkRegistration } from '../payments/payment.service.ts';
import * as events from '../events/event.repo.ts';
import { requirePublicEvent } from '../public/public.service.ts';
import type { RegistrationDoc, TicketTypeDoc } from './ticket.models.ts';
import * as tickets from './ticket.repo.ts';
import type { Scope } from './ticket.repo.ts';
import { endRegistration, personFor } from './places.ts';
import { labelled } from './ticket.service.ts';

const MINUTE_MS = 60_000;
/** Long enough to open an email, and short enough that nobody can block places with made-up addresses. */
const HELD_MS = 30 * MINUTE_MS;
/** For paying. A bank can take a while, and the form of the payment service is open during that. */
const PAY_MS = 15 * MINUTE_MS;
/** Somebody who waited may be asleep when a place becomes free. */
const OFFER_MS = 24 * 60 * MINUTE_MS;

type Using = {
  jobs: Pick<JobSender, 'addOrLater'>;
  hasEmail: boolean;
  /** null = only free tickets. */
  payments: PaymentProvider | null;
  logger: Logger;
};

/** Why nobody can take this ticket at all, whether it is full or not. */
const isClosed = (
  { isOpen, closesAt, pricePaise }: TicketTypeDoc,
  canPay: boolean,
  now = new Date(),
) => !isOpen || (closesAt !== null && closesAt <= now) || (pricePaise > 0 && !canPay);

async function scopeOfPublic(slug: string): Promise<Scope> {
  const event = await requirePublicEvent(slug);
  return { organizationId: event.organizationId.toString(), eventId: event._id.toString() };
}

export async function readPublicRegistration(
  slug: string,
  { hasEmail, payments }: Using,
): Promise<PublicRegistration> {
  const scope = await scopeOfPublic(slug);
  const [types, questions] = await Promise.all([
    tickets.listTypes(scope),
    tickets.readQuestions(scope),
  ]);
  const ticketTypes = await Promise.all(
    types.map(async (type) => {
      const { _id, name, description, limit, taken, pricePaise } = type;
      const id = _id.toString();
      const isFull =
        limit !== null && (taken >= limit || (await tickets.countWaiting(scope, id)) > 0);
      const state = isClosed(type, payments !== null) ? 'closed' : isFull ? 'full' : 'free';
      return { id, name, description, pricePaise, state } as const;
    }),
  );
  return { ticketTypes, questions, canWait: hasEmail };
}

/** Asks for the email with the ticket. `at` makes each request a job of its own. */
const sendTicket = ({ jobs }: Using, { _id, organizationId }: RegistrationDoc) =>
  jobs.addOrLater('ticket.send', {
    organizationId: organizationId.toString(),
    registrationId: _id.toString(),
    at: Date.now(),
    about: 'ticket',
  });

/**
 * Takes a place for somebody. With an email service the place is only held until they confirm their
 * address. Without one they get the ticket at once, because there is no way to ask them.
 */
export async function register(slug: string, input: Register, using: Using): Promise<Registered> {
  const { hasEmail } = using;
  const scope = await scopeOfPublic(slug);
  const questions = await tickets.readQuestions(scope);
  const problems = Object.entries(checkAnswers(questions, input.answers));
  if (problems.length > 0) {
    throw badRequest(
      'Some answers are missing.',
      problems.map(([id, message]) => ({ path: `answers.${id}`, message })),
    );
  }
  const { ticketTypeId, name, email, wantsNews } = input;
  const now = new Date();

  const { doc, isNew } = await inTransaction(async (session) => {
    const known = await tickets.findLiveByEmail(scope, email, session);
    if (known) return { doc: known, isNew: false };
    const type = await tickets.findType(scope, ticketTypeId, session);
    if (!type) throw notFound('There is no such ticket.');
    if (isClosed(type, using.payments !== null, now))
      throw conflict('closed', 'This ticket is not given out any more.');
    // Whoever waits comes first, also when a place has just become free
    const isNext = (await tickets.countWaiting(scope, ticketTypeId, session)) === 0;
    const hasPlace = isNext && (await tickets.takePlace(scope, ticketTypeId, session));
    if (!hasPlace && !(hasEmail && input.canWait)) {
      throw conflict('full', 'All places are taken.');
    }
    const { pricePaise } = type;
    const taken = pricePaise > 0 ? 'unpaid' : hasEmail ? 'unconfirmed' : 'confirmed';
    const status = hasPlace ? taken : 'waiting';
    const heldMs = { unpaid: PAY_MS, unconfirmed: HELD_MS, confirmed: 0, waiting: 0 }[status];
    const values = {
      ...scope,
      ticketTypeId,
      name,
      email,
      status,
      pricePaise,
      answers: labelled(questions, input.answers),
      consents: wantsNews ? [{ to: 'news' as const, wording: NEWS_CONSENT, at: now }] : [],
      heldUntil: heldMs > 0 ? new Date(now.getTime() + heldMs) : null,
      personId:
        status === 'confirmed' ? await personFor(scope.organizationId, input, session) : null,
    } as const;
    return { doc: await tickets.insert(values, session), isNew: true };
  });

  // Paying says enough about an address, and the ticket is sent there afterwards
  if (isNew && doc.status === 'unpaid') return { status: 'pay', code: doc.code };
  if (!hasEmail) {
    // Honest about it, because there is no email that could tell them
    if (!isNew) {
      throw conflict(
        'has-ticket',
        doc.status === 'unpaid'
          ? 'Somebody is paying for this address at the moment. Try again in 15 minutes.'
          : 'There is already a ticket for this address. Ask the organisers if you have lost it.',
      );
    }
    return { status: 'confirmed', code: doc.code };
  }
  await sendTicket(using, doc);
  // The same answer whether they were known or not: nobody can find out who comes
  return { status: isNew && doc.status === 'waiting' ? 'waiting' : 'check_email', code: null };
}

// With the code -----------------------------------------------------------------------------------

async function requireTicket(code: string, session?: ClientSession): Promise<RegistrationDoc> {
  const doc = await tickets.findByCode(code, session);
  if (!doc) throw notFound('There is no such ticket.');
  return doc;
}

export async function readTicket(code: string): Promise<Ticket> {
  const doc = await requireTicket(code);
  const scope = { organizationId: doc.organizationId.toString(), eventId: doc.eventId.toString() };
  const [event, type] = await Promise.all([
    events.findEvent(scope.organizationId, scope.eventId),
    tickets.findType(scope, doc.ticketTypeId.toString()),
  ]);
  if (!event || !type) throw notFound('There is no such ticket.');
  return {
    code,
    name: doc.name,
    ticketType: type.name,
    status: doc.status,
    heldUntil: doc.heldUntil?.toISOString() ?? null,
    pricePaise: doc.pricePaise,
    checkedInAt: doc.checkedInAt?.toISOString() ?? null,
    event: {
      name: event.name,
      slug: event.status === 'published' ? event.slug : null,
      timezone: event.timezone,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt.toISOString(),
    },
  };
}

/** Whoever has the code got the email, so the address is right. Safe to do again. */
export async function confirmTicket(code: string): Promise<Ticket> {
  await inTransaction(async (session) => {
    const doc = await requireTicket(code, session);
    if (doc.status === 'confirmed') return;
    const isLate = doc.heldUntil !== null && doc.heldUntil <= new Date();
    if (doc.status === 'unpaid') throw conflict('not-paid', 'This ticket has to be paid first.');
    if (doc.status !== 'unconfirmed' || isLate) {
      throw conflict('not-held', 'This place is not held for you any more. Please register again.');
    }
    const personId = await personFor(doc.organizationId.toString(), doc, session);
    await tickets.move(
      doc,
      'unconfirmed',
      { status: 'confirmed', heldUntil: null, personId },
      session,
    );
  });
  return readTicket(code);
}

/** When somebody comes back from paying. We ask the service, and do not believe the browser. */
export async function checkPayment(code: string, using: Using): Promise<Ticket> {
  const doc = await requireTicket(code);
  if (doc.status === 'unpaid' && using.payments) {
    await checkRegistration(doc, { ...using, provider: using.payments });
  }
  return readTicket(code);
}

/** Somebody gives their own ticket back. Not after they have come in. */
export async function giveTicketBack(code: string): Promise<Ticket> {
  await inTransaction(async (session) => {
    const doc = await requireTicket(code, session);
    if (doc.checkedInAt) throw conflict('checked-in', 'This ticket was used already.');
    await endRegistration(doc, 'cancelled', session);
  });
  return readTicket(code);
}

// Housekeeping ------------------------------------------------------------------------------------

/** False when somebody has paid after all, or when the payment service cannot be asked now. */
async function isCertainlyUnpaid(doc: RegistrationDoc, using: Using): Promise<boolean> {
  if (!using.payments) return true;
  try {
    await checkRegistration(doc, { ...using, provider: using.payments });
  } catch (error) {
    using.logger.error({ err: error }, 'a held place could not be checked for its payment');
    return false;
  }
  const now = await tickets.find(doc.organizationId.toString(), doc._id.toString());
  return now?.status === 'unpaid';
}

const OFFERS_AT_ONCE = 200;
/** Gives held places back that nobody confirmed, and offers free ones to those who wait, in order. */
export async function lookAfterPlaces(organizationId: string, using: Using): Promise<void> {
  for (const doc of await tickets.listOverdue(organizationId, new Date())) {
    // The money may be there and only the news about it is missing
    if (doc.status === 'unpaid' && !(await isCertainlyUnpaid(doc, using))) continue;
    await inTransaction((session) => endRegistration(doc, 'expired', session));
  }
  const full = new Set<string>();
  for (const doc of await tickets.listWaiting(organizationId, OFFERS_AT_ONCE)) {
    const typeId = doc.ticketTypeId.toString();
    if (full.has(typeId)) continue;
    const scope = { organizationId, eventId: doc.eventId.toString() };
    const offered = await inTransaction(async (session) => {
      if (!(await tickets.takePlace(scope, typeId, session))) return null;
      const heldUntil = new Date(Date.now() + OFFER_MS);
      const status = doc.pricePaise > 0 ? 'unpaid' : 'unconfirmed';
      const moved = await tickets.move(doc, 'waiting', { status, heldUntil }, session);
      // They have given up in the meantime, so the place stays free
      if (!moved) await tickets.givePlaceBack(doc, session);
      return moved;
    });
    if (offered) await sendTicket(using, offered);
    else full.add(typeId);
  }
}
