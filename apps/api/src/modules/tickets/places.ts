import type { ClientSession, Types } from 'mongoose';
import * as people from '../people/person.repo.ts';
import type { RegistrationDoc } from './ticket.models.ts';
import * as tickets from './ticket.repo.ts';

/**
 * The person behind a ticket, for messages and for the schedule. Somebody who is known by their address
 * keeps the name that the organisers gave them.
 */
export async function personFor(
  organizationId: string,
  { name, email }: Pick<RegistrationDoc, 'name' | 'email'>,
  session: ClientSession,
): Promise<Types.ObjectId> {
  const [known] = email ? await people.findByEmails(organizationId, [email], session) : [];
  if (known) return known._id;
  return (await people.insert(organizationId, { name, email, phone: null }, session))._id;
}

/** Ends a registration and gives its place back. True when it did. */
export async function endRegistration(
  doc: RegistrationDoc,
  status: 'cancelled' | 'expired',
  session: ClientSession,
): Promise<boolean> {
  if (doc.status === 'cancelled' || doc.status === 'expired') return false;
  if (!(await tickets.move(doc, doc.status, { status, heldUntil: null }, session))) return false;
  if (doc.status !== 'waiting') await tickets.givePlaceBack(doc, session);
  return true;
}
