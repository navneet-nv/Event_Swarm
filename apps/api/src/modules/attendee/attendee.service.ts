import { randomInt } from 'node:crypto';
import type {
  Certificate,
  Feedback,
  FeedbackNumbers,
  MadeCertificates,
  MyData,
  MyDay,
  PageQuery,
  SaveFeedback,
} from '@elswarm/shared';
import mongoose from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import { readPage, startingAfter } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { CallModel, type CallDoc } from '../calls/call.models.ts';
import * as events from '../events/event.repo.ts';
import { DeliveryModel, type DeliveryDoc } from '../messages/campaign.models.ts';
import { findById as findOrganization } from '../organizations/organization.repo.ts';
import * as payments from '../payments/payment.repo.ts';
import { getPublicEvent } from '../public/public.service.ts';
import type { RegistrationDoc } from '../tickets/ticket.models.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import {
  CertificateModel,
  FeedbackModel,
  type CertificateDoc,
  type FeedbackDoc,
} from './attendee.models.ts';
import { toCalendar } from './calendar.ts';
import { erase } from './erase.ts';

/** Only a ticket that is good has a page with a day on it. */
async function requireTicket(code: string): Promise<RegistrationDoc> {
  const doc = await tickets.findByCode(code);
  if (doc?.status !== 'confirmed') throw notFound('There is no such ticket.');
  return doc;
}
const scopeOf = ({ organizationId, eventId }: RegistrationDoc) => ({
  organizationId: organizationId.toString(),
  eventId: eventId.toString(),
});
async function requireEventOf(doc: RegistrationDoc) {
  const { organizationId, eventId } = scopeOf(doc);
  const event = await events.findEvent(organizationId, eventId);
  if (!event) throw notFound('There is no such ticket.');
  return event;
}
/** What is public anyway. Somebody with a ticket sees no drafts. */
async function publicSessions({ status, slug }: { status: string; slug: string | null }) {
  if (status !== 'published' || !slug) return [];
  return (await getPublicEvent(slug, false, false)).sessions;
}

export async function readMyDay(code: string, apiOrigin: string): Promise<MyDay> {
  const doc = await requireTicket(code);
  const { organizationId } = scopeOf(doc);
  const event = await requireEventOf(doc);
  const registrationId = doc._id;
  const [sessions, feedback, certificate] = await Promise.all([
    publicSessions(event),
    FeedbackModel.findOne({ organizationId, registrationId }).lean<FeedbackDoc>(),
    CertificateModel.findOne({ registrationId }).lean<CertificateDoc>(),
  ]);
  const known = new Set(sessions.map(({ id }) => id));
  return {
    sessions,
    saved: (doc.savedSessions ?? []).map(String).filter((id) => known.has(id)),
    calendar: `${apiOrigin}/api/v1/calendar/${code}.ics`,
    canGiveFeedback: event.startsAt <= new Date(),
    feedback: feedback && { stars: feedback.stars, comment: feedback.comment },
    certificate: certificate?._id ?? null,
  };
}

export async function saveSessions(code: string, sessionIds: string[]): Promise<void> {
  const doc = await requireTicket(code);
  await tickets.setSavedSessions(doc, sessionIds);
}

/** The sessions that somebody has chosen, or the whole schedule as long as they have chosen nothing. */
export async function readCalendar(code: string): Promise<string> {
  const doc = await requireTicket(code);
  const event = await requireEventOf(doc);
  const sessions = await publicSessions(event);
  const saved = new Set((doc.savedSessions ?? []).map(String));
  const chosen = sessions.filter(({ id }) => saved.size === 0 || saved.has(id));
  return toCalendar(
    event.name,
    chosen.map(({ id, title, startsAt, endsAt, room, isCancelled }) => ({
      id,
      title,
      startsAt: new Date(startsAt),
      endsAt: new Date(endsAt),
      place: room ?? '',
      isCancelled,
    })),
  );
}

export async function saveFeedback(code: string, input: SaveFeedback): Promise<void> {
  const doc = await requireTicket(code);
  const event = await requireEventOf(doc);
  if (event.startsAt > new Date()) throw conflict('too-early', 'The event has not begun yet.');
  await FeedbackModel.updateOne(
    { organizationId: doc.organizationId, registrationId: doc._id },
    { $set: input, $setOnInsert: { eventId: doc.eventId } },
    { upsert: true },
  );
}

// My data ----------------------------------------------------------------------------------------

export async function readMyData(code: string): Promise<MyData> {
  const doc = await tickets.findByCode(code);
  if (!doc) throw notFound('There is no such ticket.');
  const { organizationId } = scopeOf(doc);
  const personId = doc.personId?.toString();
  const [event, organization, paid, messages, calls, feedback] = await Promise.all([
    requireEventOf(doc),
    findOrganization(organizationId),
    payments.listFor(organizationId, [doc._id.toString()]),
    personId ? DeliveryModel.find({ organizationId, personId }).lean<DeliveryDoc[]>() : [],
    personId ? CallModel.find({ organizationId, personId }).lean<CallDoc[]>() : [],
    FeedbackModel.findOne({ organizationId, registrationId: doc._id }).lean<FeedbackDoc>(),
  ]);
  const { name, email, status, answers, consents, createdAt, checkedInAt } = doc;
  return {
    event: event.name,
    organization: organization?.name ?? '',
    registration: {
      name,
      email,
      status,
      registeredAt: createdAt.toISOString(),
      checkedInAt: checkedInAt?.toISOString() ?? null,
      answers: answers.map(({ question, answer }) => ({ question, answer })),
      consents: consents.map(({ to, wording, at }) => ({ to, wording, at: at.toISOString() })),
      feedback: feedback && { stars: feedback.stars, comment: feedback.comment },
    },
    payments: paid.map(({ amountPaise, status: state, paidAt }) => ({
      rupees: amountPaise / 100,
      status: state,
      paidAt: paidAt?.toISOString() ?? null,
    })),
    messages: messages.map(({ address, status: state, doneAt }) => ({
      to: address,
      status: state,
      at: doneAt?.toISOString() ?? null,
    })),
    calls: calls.map(({ phone, status: state, result, note, answeredAt }) => ({
      to: phone,
      status: state,
      result,
      note,
      at: answeredAt?.toISOString() ?? null,
    })),
  };
}

/** Whoever holds the ticket may have everything about it deleted. The ticket goes with it. */
export async function eraseMyData(code: string): Promise<void> {
  await inTransaction(async (session) => {
    const doc = await tickets.findByCode(code, session);
    if (!doc) throw notFound('There is no such ticket.');
    await erase(doc, 'system', session);
  });
}

// Certificates -----------------------------------------------------------------------------------

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Sixty random bits. Nobody finds a real one by trying. */
const makeCode = () =>
  Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** For everybody who came in and has none yet. Safe to do again, for example for those who came late. */
export async function makeCertificates(
  org: OrgContext,
  eventId: string,
  text: string,
): Promise<MadeCertificates> {
  const event = await events.findEvent(org.id, eventId);
  const organization = await findOrganization(org.id);
  if (!event || !organization) throw notFound();
  const all = await tickets.listConfirmed({ organizationId: org.id, eventId });
  const here = all.filter(({ checkedInAt }) => checkedInAt !== null);
  const before = await CertificateModel.find({ organizationId: org.id, eventId }, { registrationId: 1 }).lean<Pick<CertificateDoc, 'registrationId'>[]>(); // prettier-ignore
  const done = new Set(before.map(({ registrationId }) => registrationId.toString()));
  const missing = here.filter(({ _id }) => !done.has(_id.toString()));
  await inTransaction(async (session) => {
    await CertificateModel.insertMany(
      missing.map(({ _id, name }) => ({
        _id: makeCode(),
        organizationId: org.id,
        eventId,
        registrationId: _id,
        name,
        text,
        event: event.name,
        organization: organization.name,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timezone: event.timezone,
      })),
      { session },
    );
    await audit.record(org, 'certificates.made', eventId, session, { made: missing.length });
  });
  return {
    made: missing.length,
    total: done.size + missing.length,
    absent: all.length - here.length,
  };
}

/** For anybody who wants to know whether a certificate is real. */
export async function readCertificate(code: string): Promise<Certificate> {
  const doc = await CertificateModel.findOne({ _id: code }).lean<CertificateDoc>();
  if (!doc) throw notFound('There is no certificate with this code. It is not valid.');
  return {
    code,
    name: doc.name,
    text: doc.text,
    event: doc.event,
    organization: doc.organization,
    startsAt: doc.startsAt.toISOString(),
    endsAt: doc.endsAt.toISOString(),
    timezone: doc.timezone,
    issuedAt: doc.createdAt.toISOString(),
  };
}

// Feedback, for organisers -----------------------------------------------------------------------

async function requireEvent(org: OrgContext, eventId: string) {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
  return { organizationId: org.id, eventId };
}
/** Without names: people are more honest then, and nobody needs to know. */
export async function listFeedback(org: OrgContext, eventId: string, query: PageQuery) {
  const scope = await requireEvent(org, eventId);
  const { docs, nextCursor } = await readPage(
    query,
    (doc: FeedbackDoc) => doc.createdAt,
    (page) =>
      FeedbackModel.find({
        ...scope,
        ...startingAfter<FeedbackDoc>('createdAt', page.after, 'down'),
      })
        .sort({ createdAt: -1, _id: -1 })
        .limit(page.limit)
        .lean<FeedbackDoc[]>(),
  );
  const data = docs.map(({ _id, stars, comment, createdAt }): Feedback => ({
    id: _id.toString(),
    stars,
    comment,
    at: createdAt.toISOString(),
  }));
  return { data, nextCursor };
}

export async function readFeedbackNumbers(
  org: OrgContext,
  eventId: string,
): Promise<FeedbackNumbers> {
  const scope = await requireEvent(org, eventId);
  const id = (text: string) => new mongoose.Types.ObjectId(text);
  const [rows, certificates] = await Promise.all([
    FeedbackModel.aggregate<{ _id: number; count: number }>([
      { $match: { organizationId: id(org.id), eventId: id(eventId) } },
      { $group: { _id: '$stars', count: { $sum: 1 } } },
    ]),
    CertificateModel.countDocuments({ ...scope }),
  ]);
  const byStars = [1, 2, 3, 4, 5].map((stars) => rows.find(({ _id }) => _id === stars)?.count ?? 0);
  const answers = byStars.reduce((sum, count) => sum + count, 0);
  const sum = byStars.reduce((all, count, at) => all + count * (at + 1), 0);
  return {
    answers,
    byStars,
    average: answers > 0 ? Math.round((sum / answers) * 100) / 100 : null,
    certificates,
  };
}
