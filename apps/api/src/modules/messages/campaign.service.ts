import type { ClientSession } from 'mongoose';
import { badRequest, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import * as people from '../people/person.repo.ts';
import * as campaigns from './campaign.repo.ts';

export type NewMessage = { eventId: string; subject: string; text: string; personIds: string[] };

/**
 * Writes down one message for each person. Nothing is sent here: that is the job campaign.send, which
 * has to be asked for when this transaction is saved.
 */
export async function createCampaign(
  org: OrgContext,
  { eventId, subject, text, personIds }: NewMessage,
  session: ClientSession,
): Promise<string> {
  if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
  const ids = [...new Set(personIds)];
  if (ids.length === 0) throw badRequest('Nobody would get this message.');
  const found = await people.findMany(org.id, ids, session);
  if (found.length < ids.length) throw notFound('One of these people does not exist any more.');

  const values = { organizationId: org.id, eventId, subject, text, by: org.userId };
  const created = await campaigns.insert(values, session);
  const campaignId = created._id.toString();
  await campaigns.insertDeliveries(
    { organizationId: org.id, campaignId },
    found.map(({ _id, email }) => ({
      personId: _id,
      address: email ?? '',
      // In the list as well, so that nobody thinks that everybody was told
      status: email ? 'pending' : 'failed',
      problem: email ? null : 'This person has no email address.',
    })),
    session,
  );
  await audit.record(org, 'campaign.created', campaignId, session, { people: found.length });
  return campaignId;
}
