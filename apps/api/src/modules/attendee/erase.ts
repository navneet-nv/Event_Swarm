import mongoose, { type ClientSession } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import * as audit from '../audit/audit.repo.ts';
import { CallModel } from '../calls/call.models.ts';
import { TeamModel } from '../contest/contest.models.ts';
import { DeliveryModel } from '../messages/campaign.models.ts';
import * as people from '../people/person.repo.ts';
import { RunModel } from '../runs/run.models.ts';
import * as sessions from '../schedule/session.repo.ts';
import { endRegistration } from '../tickets/places.ts';
import { RegistrationModel, type RegistrationDoc } from '../tickets/ticket.models.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import { CertificateModel, FeedbackModel } from './attendee.models.ts';

const NOBODY = 'Deleted';

/**
 * Forgets somebody. The place in the numbers stays, and so do payments with their amounts, because tax law
 * wants those for years. Names, addresses, answers and what was said are gone.
 *
 * Whoever speaks at an event stays in its schedule: that is what the organisers have written down about
 * their own event, and not what somebody typed into a form.
 */
export async function erase(
  doc: RegistrationDoc,
  actor: string,
  session: ClientSession,
): Promise<void> {
  const organizationId = doc.organizationId.toString();
  const { _id, personId, eventId } = doc;
  await endRegistration(doc, 'cancelled', session);
  // Past the schema, in which most of this can never change
  const write = { session };
  await RegistrationModel.collection.updateOne(
    { organizationId: doc.organizationId, _id },
    {
      $set: {
        name: NOBODY,
        email: null,
        answers: [],
        consents: [],
        personId: null,
        searchText: '',
        savedSessions: [],
        erasedAt: new Date(),
      },
    },
    write,
  );
  await FeedbackModel.deleteMany({ organizationId, registrationId: _id }, write);
  await CertificateModel.deleteMany({ registrationId: _id }, write);
  await TeamModel.updateMany(
    { organizationId, eventId, members: _id },
    { $pull: { members: _id } },
    write,
  );
  await TeamModel.deleteMany(
    { organizationId, eventId, members: mongoose.trusted({ $size: 0 }), project: null },
    write,
  );

  const id = personId?.toString();
  const isNeeded =
    !id ||
    (await sessions.countWithPerson(organizationId, id, session)) > 0 ||
    (await tickets.hasLiveTicket(organizationId, id, session));
  if (!isNeeded) {
    const scope = { organizationId: doc.organizationId, personId };
    await DeliveryModel.collection.updateMany(
      scope,
      { $set: { name: NOBODY, address: '' } },
      write,
    );
    const calls = await CallModel.find({ organizationId, personId: id }, { _id: 1 }).session(
      session,
    );
    await RunModel.deleteMany(
      {
        organizationId,
        audience: 'callee',
        conversationId: mongoose.trusted({ $in: calls.map((call) => call._id) }),
      },
      write,
    );
    await CallModel.collection.updateMany(
      scope,
      { $set: { name: NOBODY, phone: '', note: null } },
      write,
    );
    await people.remove(organizationId, id, session);
  }
  const details = { withPerson: !isNeeded };
  const subjectId = _id.toString();
  await audit.append(
    { organizationId, actor, action: 'registration.erased', subjectId, details },
    session,
  );
}

/** How long after an event the details of its visitors are kept. */
export const KEEP_MS = 365 * 24 * 60 * 60 * 1000;
const AT_ONCE = 200;
/** For housekeeping: a year after an event nobody needs to know any more who had been there. */
export async function eraseOld(organizationId: string, now = new Date()): Promise<number> {
  const old = await tickets.listOfOldEvents(organizationId, new Date(+now - KEEP_MS), AT_ONCE);
  for (const doc of old) await inTransaction((session) => erase(doc, 'system', session));
  return old.length;
}
