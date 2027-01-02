import { toLocal, type Session } from '@elswarm/shared';

/** Sessions move and grow in steps of this many minutes. */
export const STEP = 15;
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

export type Place = Pick<Session, 'startsAt' | 'endsAt' | 'roomId'>;
export const placeOf = ({ startsAt, endsAt, roomId }: Place): Place => ({
  startsAt,
  endsAt,
  roomId,
});
export const isSamePlace = (a: Place, b: Place) =>
  a.startsAt === b.startsAt && a.endsAt === b.endsAt && a.roomId === b.roomId;

export const dayOf = (iso: string, timezone: string) => toLocal(iso, timezone).slice(0, 10);
/** Minutes since the day began, as the clocks at the event show it. More than 1440 after midnight. */
export function minutesOf(iso: string, day: string, timezone: string): number {
  const local = toLocal(iso, timezone);
  const days = (Date.parse(local.slice(0, 10)) - Date.parse(day)) / (DAY_MINUTES * MINUTE_MS);
  return days * DAY_MINUTES + Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
}

const shift = (iso: string, minutes: number) =>
  new Date(Date.parse(iso) + minutes * MINUTE_MS).toISOString();
export const moved = (place: Place, minutes: number, roomId: string | null): Place => ({
  startsAt: shift(place.startsAt, minutes),
  endsAt: shift(place.endsAt, minutes),
  roomId,
});
/** Never shorter than one step. */
export function resized(place: Place, minutes: number): Place {
  const end = Math.max(
    Date.parse(place.endsAt) + minutes * MINUTE_MS,
    Date.parse(place.startsAt) + STEP * MINUTE_MS,
  );
  return { ...place, endsAt: new Date(end).toISOString() };
}

export type Clash = { title: string; who: string | null };
/**
 * What is in the way of a session at this place: another one in the same room, or with the same person.
 * The server looks at it again when it is saved, and knows about the other events as well.
 */
export function clashOf(all: Session[], moving: Session, place: Place): Clash | null {
  const ids = new Set(moving.people.map(({ personId }) => personId));
  for (const other of all) {
    if (other.id === moving.id || other.status === 'cancelled') continue;
    if (other.startsAt >= place.endsAt || place.startsAt >= other.endsAt) continue;
    if (place.roomId && other.roomId === place.roomId) return { title: other.title, who: null };
    const person = other.people.find(({ personId }) => ids.has(personId));
    if (person) return { title: other.title, who: person.name };
  }
  return null;
}

export type Lane = { lane: number; lanes: number };
/** Puts sessions that overlap next to each other, which drafts in one room may do. */
export function toLanes(sessions: readonly { id: string; startsAt: string; endsAt: string }[]) {
  const lanes = new Map<string, Lane>();
  let group: { id: string; lane: number }[] = [];
  let ends: string[] = [];
  const close = () => {
    for (const { id, lane } of group) lanes.set(id, { lane, lanes: ends.length });
    [group, ends] = [[], []];
  };
  for (const { id, startsAt, endsAt } of sessions.toSorted((a, b) =>
    a.startsAt.localeCompare(b.startsAt),
  )) {
    // Nothing that is still going on: a new group, which has the whole width again
    if (ends.every((end) => end <= startsAt)) close();
    const free = ends.findIndex((end) => end <= startsAt);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = endsAt;
    group.push({ id, lane });
  }
  close();
  return lanes;
}

/** The hours that a day shows: always the usual ones, and more when something is earlier or later. */
export function hoursOf(
  spans: readonly { from: number; to: number }[],
): [from: number, to: number] {
  const first = Math.min(8 * 60, ...spans.map(({ from }) => from));
  const last = Math.max(20 * 60, ...spans.map(({ to }) => to));
  return [Math.floor(first / 60) * 60, Math.ceil(last / 60) * 60];
}
