import type { PublicEvent } from '@elswarm/shared';
import { notFound } from '../../lib/errors.ts';
import { findAddress } from '../events/address.ts';
import type { EventDoc } from '../events/event.models.ts';
import * as events from '../events/event.repo.ts';
import { findPublicHelpline } from '../helpline/helpline.service.ts';
import * as people from '../people/person.repo.ts';
import * as sessions from '../schedule/session.repo.ts';

/** The event behind a public address. A draft looks the same as an address that never existed. */
export async function requirePublicEvent(slug: string): Promise<EventDoc> {
  const address = await findAddress(slug);
  const event = address && (await events.findEvent(address.organizationId, address.eventId));
  if (event?.status !== 'published') throw notFound('This event does not exist, or is not public.');
  return event;
}

export async function getPublicEvent(
  slug: string,
  hasAssistant: boolean,
  hasVoice: boolean,
): Promise<PublicEvent> {
  const event = await requirePublicEvent(slug);
  const organizationId = event.organizationId.toString();
  const eventId = event._id.toString();
  const scope = { organizationId, eventId };
  const [rooms, all, helpline] = await Promise.all([
    events.listRooms(organizationId, eventId),
    sessions.listAll(scope),
    // Without a model there is nobody to talk to, whatever the organisers have set
    hasAssistant ? findPublicHelpline(scope, hasVoice) : null,
  ]);
  const shown = all.filter(({ status }) => status !== 'draft');
  const ids = shown.flatMap(({ people: list }) => list.map(({ personId }) => personId.toString()));
  const found = await people.findMany(organizationId, [...new Set(ids)]);
  const names = new Map(found.map(({ _id, name }) => [_id.toString(), name]));
  const roomNames = new Map(rooms.map(({ _id, name }) => [_id.toString(), name]));
  return {
    slug,
    name: event.name,
    about: event.about ?? '',
    timezone: event.timezone,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    helpline,
    sessions: shown
      .toSorted((a, b) => +a.startsAt - +b.startsAt)
      .map((doc) => ({
        id: doc._id.toString(),
        title: doc.title,
        startsAt: doc.startsAt.toISOString(),
        endsAt: doc.endsAt.toISOString(),
        room: roomNames.get(doc.roomId?.toString() ?? '') ?? null,
        people: doc.people.flatMap(({ personId, part }) => {
          const name = names.get(personId.toString());
          return name ? [{ name, part }] : [];
        }),
        audience: doc.audience,
        isCancelled: doc.status === 'cancelled',
      })),
  };
}
