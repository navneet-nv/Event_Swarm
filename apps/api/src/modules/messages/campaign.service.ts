import {
  fillPlaceholders,
  type Campaign,
  type DeliveryQuery,
  type PageQuery,
  type Preview,
  type SendCampaign,
} from '@elswarm/shared';
import type { ClientSession, Types } from 'mongoose';
import { badRequest, notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import type { PersonDoc } from '../people/person.model.ts';
import * as people from '../people/person.repo.ts';
import type { CampaignDoc, DeliveryDoc } from './campaign.models.ts';
import * as campaigns from './campaign.repo.ts';
import { suppressedOf } from './suppression.ts';

export type NewMessage = { eventId: string; subject: string; text: string; personIds: string[] };
type MessagePreview = Extract<Preview, { kind: 'message.send_campaign' }>;

const EXAMPLES = 3;
const MAX_NAMES = 20;

/** Stands for the address of the public page until the message is sent. */
const LINK_EXAMPLE = '(the public page of the event)';

async function findEverybody(
  org: OrgContext,
  personIds: string[],
  session: ClientSession | null = null,
): Promise<PersonDoc[]> {
  const ids = [...new Set(personIds)];
  if (ids.length === 0) throw badRequest('Nobody would get this message.');
  const found = await people.findMany(org.id, ids, session);
  if (found.length < ids.length) throw notFound('One of these people does not exist any more.');
  return found;
}

/** Who gets it, who cannot, and how it will look. */
export async function previewMessage(
  org: OrgContext,
  eventId: string,
  { subject, text, personIds }: SendCampaign,
): Promise<MessagePreview> {
  const event = await events.findEvent(org.id, eventId);
  if (!event) throw notFound();
  const everybody = await findEverybody(org, personIds);
  const addresses = everybody.flatMap(({ email }) => email ?? []);
  const suppressed = await suppressedOf(org.id, addresses);
  const withoutAddress = everybody.filter(({ email }) => !email).map(({ name }) => name);
  const reached = everybody.filter(({ email }) => email && !suppressed.has(email));
  if (reached.length === 0) throw badRequest('None of these people can be reached by email.');
  // The longest name first: that is where a text looks wrong
  const examples = reached.toSorted((a, b) => b.name.length - a.name.length).slice(0, EXAMPLES);
  return {
    kind: 'message.send_campaign',
    subject,
    text,
    recipients: reached.length,
    withoutAddress: withoutAddress.slice(0, MAX_NAMES),
    unsubscribed: everybody.length - reached.length - withoutAddress.length,
    examples: examples.map(({ name }) => {
      const values = { name, event: event.name, link: LINK_EXAMPLE };
      return {
        name,
        subject: fillPlaceholders(subject, values),
        text: fillPlaceholders(text, values),
      };
    }),
  };
}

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
  const everybody = await findEverybody(org, personIds, session);
  const addresses = everybody.flatMap(({ email }) => email ?? []);
  const suppressed = await suppressedOf(org.id, addresses, session);

  const values = { organizationId: org.id, eventId, subject, text, by: org.userId };
  const created = await campaigns.insert(values, session);
  const campaignId = created._id.toString();
  await campaigns.insertDeliveries(
    { organizationId: org.id, campaignId },
    everybody.map(({ _id, name, email }) => {
      const delivery = { personId: _id, name, address: email ?? '' };
      // In the list as well, so that nobody thinks that everybody was told
      const problem = !email
        ? 'This person has no email address.'
        : suppressed.has(email)
          ? 'They do not get emails any more.'
          : null;
      return { ...delivery, status: problem ? 'cancelled' : 'pending', problem };
    }),
    session,
  );
  await audit.record(org, 'campaign.created', campaignId, session, { people: everybody.length });
  return campaignId;
}

// Looking at them ---------------------------------------------------------------------------------

export async function listCampaigns(org: OrgContext, eventId: string, query: PageQuery) {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
  const { docs, nextCursor } = await readPage(
    query,
    (doc: CampaignDoc) => doc.createdAt,
    (page) => campaigns.listCampaigns(org.id, eventId, page),
  );
  const data = await Promise.all(
    docs.map(async (doc): Promise<Campaign> => {
      const campaignId = doc._id.toString();
      return {
        id: campaignId,
        subject: doc.subject,
        status: doc.status,
        counts: await campaigns.count({ organizationId: org.id, campaignId }),
        createdAt: doc.createdAt.toISOString(),
      };
    }),
  );
  return { data, nextCursor };
}

type Placed = { _id: Types.ObjectId; doc: DeliveryDoc; place: number };

export async function listDeliveries(org: OrgContext, campaignId: string, query: DeliveryQuery) {
  const scope = { organizationId: org.id, campaignId };
  if (!(await campaigns.find(scope))) throw notFound();
  const { docs, nextCursor } = await readPage(
    query,
    ({ place }: Placed) => new Date(place),
    async (page) =>
      (await campaigns.listDeliveries(scope, query.status, page)).map((found) => ({
        ...found,
        _id: found.doc._id,
      })),
  );
  const data = docs.map(({ doc: { _id, name, status, problem, doneAt } }) => ({
    id: _id.toString(),
    name,
    status,
    problem,
    at: doneAt?.toISOString() ?? null,
  }));
  return { data, nextCursor };
}
