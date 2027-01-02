import { toLocal } from '@elswarm/shared';
import type { Types } from 'mongoose';
import { notFound } from '../lib/errors.ts';
import type { Figures } from './amounts.ts';
import type { CallTask } from './call-task.ts';
import type { OrgContext } from '../middleware/require-org.ts';
import type { EventDoc, RoomDoc } from '../modules/events/event.models.ts';
import * as events from '../modules/events/event.repo.ts';
import * as people from '../modules/people/person.repo.ts';
import type { SessionDoc } from '../modules/schedule/schedule.models.ts';
import * as sessions from '../modules/schedule/session.repo.ts';

/**
 * Who asks, and about which event. It comes from the request and never from the model, so there is no
 * sentence that leads to the data of somebody else.
 */
export type AgentContext = {
  org: OrgContext;
  eventId: string;
  /** Who suggests something: our own assistant, or the name of another AI app. */
  agent: string;
  /** For a visitor: only what is public. */
  isPublic: boolean;
  /** Titles of the articles that were found, in the order of their numbers. */
  sources: string[];
  /** Amounts that a tool has given out. What is said about money has to be among them. */
  figures?: Figures;
  /** On the phone: what the call is for. */
  call?: CallTask;
};

/** A session as the model sees it: short, with times as they are on the wall at the event. */
export type SessionLine = {
  id: string;
  title: string;
  day: string;
  start: string;
  end: string;
  room: string | null;
  people: string[];
  status: SessionDoc['status'];
};

export type Schedule = {
  event: EventDoc;
  rooms: RoomDoc[];
  sessions: SessionDoc[];
  line: (doc: SessionDoc) => SessionLine;
};

/** The end of an ID is enough to name a session, and much less for a model to get wrong. */
const refOf = (id: Types.ObjectId) => id.toString().slice(-6);

export async function loadSchedule({
  org,
  eventId,
  isPublic,
}: Pick<AgentContext, 'org' | 'eventId' | 'isPublic'>): Promise<Schedule> {
  const event = await events.findEvent(org.id, eventId);
  if (!event || (isPublic && event.status !== 'published')) throw notFound();
  const [rooms, all] = await Promise.all([
    events.listRooms(org.id, eventId),
    sessions.listAll({ organizationId: org.id, eventId }),
  ]);
  const list = isPublic ? all.filter(({ status }) => status !== 'draft') : all;
  const ids = list.flatMap(({ people: inSession }) => inSession.map((p) => p.personId.toString()));
  const found = await people.findMany(org.id, [...new Set(ids)]);
  const names = new Map(found.map(({ _id, name }) => [_id.toString(), name]));
  const roomNames = new Map(rooms.map(({ _id, name }) => [_id.toString(), name]));
  const clock = (moment: Date) => toLocal(moment.toISOString(), event.timezone);
  return {
    event,
    rooms,
    sessions: list.toSorted((a, b) => +a.startsAt - +b.startsAt),
    line: (doc) => ({
      id: refOf(doc._id),
      title: doc.title,
      day: clock(doc.startsAt).slice(0, 10),
      start: clock(doc.startsAt).slice(11),
      end: clock(doc.endsAt).slice(11),
      room: doc.roomId ? (roomNames.get(doc.roomId.toString()) ?? null) : null,
      people: doc.people.map(
        ({ personId, part }) => `${names.get(personId.toString()) ?? 'Deleted person'} (${part})`,
      ),
      status: doc.status,
    }),
  };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function requireSession({ sessions: list }: Schedule, id: string): SessionDoc {
  const found = list.filter(({ _id }) => id.length >= 6 && _id.toString().endsWith(id));
  const [session] = found;
  if (!session || found.length > 1) {
    throw notFound(
      `There is no session with the id ${id}. Use find_sessions to get the right one.`,
    );
  }
  return session;
}

export function requireRoom({ rooms }: Schedule, name: string): RoomDoc {
  const found = rooms.find((room) => same(room.name, name));
  if (!found) {
    const names = rooms.map((room) => room.name).join(', ') || 'none';
    throw notFound(`There is no room called ${name}. The rooms are: ${names}.`);
  }
  return found;
}
