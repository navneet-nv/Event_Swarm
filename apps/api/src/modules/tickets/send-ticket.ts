import { formatPaise, toLocal } from '@elswarm/shared';
import type { Email, EmailSender } from '../../email/email-sender.ts';
import type { JobData } from '../../jobs/jobs.ts';
import { unavailable } from '../../lib/errors.ts';
import { findEvent } from '../events/event.repo.ts';
import type { MailLinks } from '../messages/mail-links.ts';
import { isDead } from '../messages/suppression.ts';
import { findById as findOrganization } from '../organizations/organization.repo.ts';
import type { RegistrationDoc } from './ticket.models.ts';
import * as tickets from './ticket.repo.ts';

type Words = { event: string; link: string; when: string; until: string; price: string };
const TEXTS: Partial<
  Record<RegistrationDoc['status'], (words: Words) => { subject: string; text: string }>
> = {
  unconfirmed: ({ event, link, until }) => ({
    subject: `Confirm your place at ${event}`,
    text: `There is a place for you at ${event}. Please confirm it until ${until}:\n${link}\n\nAfter that, the same link is your ticket. Keep this email.\n\nIf you did not ask for this, you can ignore it. The place goes to somebody else.`,
  }),
  confirmed: ({ event, link, when }) => ({
    subject: `Your ticket for ${event}`,
    text: `This is your ticket for ${event} on ${when}:\n${link}\n\nShow the code on that page at the door. If you cannot come, you can give the ticket back there.`,
  }),
  unpaid: ({ event, link, until, price }) => ({
    subject: `Pay for your place at ${event}`,
    text: `There is a place for you at ${event}. It costs ${price} and is held for you until ${until}:\n${link}\n\nAfter that it goes to somebody else. When you have paid, the same link is your ticket.`,
  }),
  waiting: ({ event, link }) => ({
    subject: `You are on the waiting list for ${event}`,
    text: `All places at ${event} are taken. You get an email as soon as one is free for you.\n\nHere you can see how it stands, or stop waiting:\n${link}`,
  }),
};

/** When money came too late or twice. They should not have to ask for it. */
const moneyBack = ({ event, price }: Words) => ({
  subject: `Your money for ${event} is on its way back`,
  text: `We got ${price} from you for ${event}, but we cannot use it: your place had gone to somebody else by then, or the ticket was paid already. So we are sending all of it back. Banks need five to seven working days for that. You do not have to do anything.`,
});

/** Sends somebody the link to their ticket, as it stands at this moment. */
export function createTicketJob({ email, links }: { email: EmailSender | null; links: MailLinks }) {
  return async (job: JobData<'ticket.send'>): Promise<void> => {
    const { organizationId, registrationId, at, about } = job;
    const doc = await tickets.find(organizationId, registrationId);
    const write = doc && (about === 'refund' ? moneyBack : TEXTS[doc.status]);
    if (!doc?.email || !write) return;
    if (!email) throw unavailable('No email service is connected, so the ticket was not sent.');
    const [organization, event] = await Promise.all([
      findOrganization(organizationId),
      findEvent(organizationId, doc.eventId.toString()),
    ]);
    if (!organization || !event) return;
    // An address that does not exist harms all our other emails. Who only wants no news gets a ticket.
    if (await isDead(organizationId, doc.email)) {
      await tickets.noteMail(doc, 'failed');
      return;
    }
    const clock = (moment: Date) => toLocal(moment.toISOString(), event.timezone).replace('T', ' ');
    const { subject, text } = write({
      event: event.name,
      link: links.ticket(doc.code),
      when: clock(event.startsAt).slice(0, 10),
      until: doc.heldUntil ? clock(doc.heldUntil) : '',
      price: formatPaise(doc.pricePaise),
    });
    const message: Email = {
      // The same for each attempt of this job, so that a broken line does not mean two emails
      key: `${registrationId}.${at}`,
      to: doc.email,
      subject,
      text: `Hello ${doc.name},\n\n${text}\n\n--\n${organization.name}`,
      fromName: organization.name,
    };
    const result = await email.send(message);
    // The queue tries again, with more and more time in between
    if (result.kind === 'later') throw new Error(result.reason);
    await tickets.noteMail(doc, result.kind === 'sent' ? 'sent' : 'failed');
  };
}
