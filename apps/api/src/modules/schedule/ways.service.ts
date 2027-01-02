import { toLocal, WAY_AIMS, type FindWays, type Way, type Ways } from '@elswarm/shared';
import { conflict, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as events from '../events/event.repo.ts';
import { countWhoSaved } from '../tickets/ticket.repo.ts';
import { rearrange, type Aim, type Item, type Plan } from './rearrange.ts';
import type { SessionDoc } from './schedule.models.ts';
import * as sessions from './session.repo.ts';

const HOUR_MS = 60 * 60_000;
/** How much longer a day could go on, when there is no other way. */
const LONGER = [0, 1, 2, 3];

const keyOf = ({ moves }: Plan) =>
  [...moves].map(([id, { start, roomId }]) => `${id} ${start} ${roomId ?? ''}`).join();

/**
 * Up to three ways to make room for a session that is late or has to go elsewhere. Nothing changes here:
 * somebody chooses one of them, and it becomes a proposal like any other change.
 */
export async function findWays(
  org: OrgContext,
  eventId: string,
  { sessionId, startsAt, roomId, keep }: FindWays,
  now = new Date(),
): Promise<Ways> {
  const scope = { organizationId: org.id, eventId };
  const event = await events.findEvent(org.id, eventId);
  if (!event) throw notFound();
  const { timezone, endsAt: eventEnd } = event;
  const [rooms, all] = await Promise.all([
    events.listRooms(org.id, eventId),
    sessions.listAll(scope),
  ]);
  const target = all.find(({ _id }) => _id.toString() === sessionId);
  if (!target) throw notFound('This session does not exist any more.');
  if (roomId && !rooms.some(({ _id }) => _id.toString() === roomId)) throw notFound();
  if (target.status === 'cancelled') throw conflict('cancelled', `“${target.title}” is cancelled.`);
  const hasStarted = (one: SessionDoc) => one.status === 'published' && one.startsAt <= now;
  if (hasStarted(target)) {
    throw conflict('session-started', `“${target.title}” has already started.`);
  }
  const wantedStart = new Date(startsAt);
  if (wantedStart <= now) throw conflict('in-the-past', 'This time is over already.');

  const dayOf = (moment: Date) => toLocal(moment.toISOString(), event.timezone).slice(0, 10);
  const day = dayOf(wantedStart);
  // Drafts may overlap until somebody publishes them, so they are in nobody's way
  const sameDay = all.filter(
    (one) =>
      one === target ||
      (one.status === 'published' && (dayOf(one.startsAt) === day || dayOf(one.endsAt) === day)),
  );
  const stays = new Set(keep);
  const items = sameDay.map((one): Item => ({
    id: one._id.toString(),
    start: +one.startsAt,
    end: +one.endsAt,
    roomId: one.roomId?.toString() ?? null,
    people: one.people.map(({ personId }) => personId.toString()),
    isFixed: hasStarted(one) || stays.has(one._id.toString()),
  }));
  const length = +target.endsAt - +target.startsAt;
  // A day may go on for as much longer as this is late, and never longer than the event
  const planned = Math.max(...sameDay.map(({ endsAt }) => +endsAt));
  const late = Math.max(0, +wantedStart - +target.startsAt);
  const latestEnd = Math.min(Math.max(planned + late, +wantedStart + length), +eventEnd);
  const endOf = ({ moves }: Plan) =>
    Math.max(...items.map((one) => (moves.get(one.id)?.start ?? one.start) + one.end - one.start));
  const question = {
    rooms: rooms.map(({ _id, capacity }) => ({ id: _id.toString(), seats: capacity })),
    wanted: {
      id: sessionId,
      start: +wantedStart,
      roomId: roomId === undefined ? (target.roomId?.toString() ?? null) : roomId,
    },
  };
  const ask = (aim: Aim, changes: { latestEnd?: number; items?: Item[] } = {}) =>
    rearrange({ ...question, items, latestEnd, aim, ...changes });

  const found = new Map<string, { plan: Plan; aims: Way['aims'] }>();
  for (const aim of WAY_AIMS) {
    const plan = ask(aim);
    if (!plan) continue;
    const known = found.get(keyOf(plan));
    if (known) known.aims.push(aim);
    else found.set(keyOf(plan), { plan, aims: [aim] });
  }

  const byId = new Map(sameDay.map((one) => [one._id.toString(), one]));
  const iso = (time: number) => new Date(time).toISOString();
  const options = await Promise.all(
    [...found.values()].map(async ({ plan, aims }): Promise<Way> => {
      const changes = [...plan.moves].flatMap(([id, place]) => {
        const doc = byId.get(id);
        if (!doc) return [];
        const before = {
          startsAt: doc.startsAt.toISOString(),
          endsAt: doc.endsAt.toISOString(),
          roomId: doc.roomId?.toString() ?? null,
        };
        const end = place.start + +doc.endsAt - +doc.startsAt;
        const after = { startsAt: iso(place.start), endsAt: iso(end), roomId: place.roomId };
        return [{ sessionId: id, title: doc.title, before, after }];
      });
      return {
        aims,
        changes,
        delayMinutes: Math.round(plan.delayMs / 60_000),
        roomChanges: plan.roomChanges,
        dayEndsAt: endOf(plan) > planned ? iso(endOf(plan)) : null,
        affected: await countWhoSaved(scope, [...plan.moves.keys()]),
      };
    }),
  );

  return {
    scheduleVersion: event.scheduleVersion,
    options,
    unless: options.length > 0 ? null : whatWouldHelp(),
  };

  /** Loosens one rule after the other, and says which ones are in the way. */
  function whatWouldHelp(): string {
    const free = items.map((one) => ({ ...one, isFixed: one.isFixed && !stays.has(one.id) }));
    for (const mayMove of stays.size > 0 ? [false, true] : [false]) {
      for (const hours of LONGER) {
        const longer = Math.min(latestEnd + hours * HOUR_MS, +eventEnd);
        const plan = ask('shortest', { latestEnd: longer, items: mayMove ? free : items });
        if (!plan) continue;
        const end = endOf(plan);
        const needed = [
          mayMove && 'one of the sessions that must stay could move',
          end > latestEnd && `the day went on until ${toLocal(iso(end), timezone).slice(11)}`,
        ].filter(Boolean);
        return `It would work if ${needed.join(', and ')}.`;
      }
    }
    return 'There is no way to do that on this day. Shorten something, or move it to another day.';
  }
}
