import { toLocal } from '@elswarm/shared';
import type { Schedule } from './context.ts';

const TIME = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(am|pm)?\b/gi;
const HOUR = /\b(1[0-2]|[1-9])\s*(am|pm)\b/gi;
/** "Hall B", "Lab 1": a word for a room and its name. */
const ROOM = /\b(hall|room|lab|auditorium|stage)\s+([A-Z]|\d{1,4}[A-Z]?)\b/gi;

const two = (number: number) => String(number).padStart(2, '0');
function to24(hours: string, minutes: string, half: string | undefined): string {
  let hour = Number(hours);
  if (half) hour = (hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  return `${two(hour)}:${minutes}`;
}

/** The times that a text names, as 09:30. */
export function timesIn(text: string): string[] {
  const exact = [...text.matchAll(TIME)].map(([, hours, minutes, half]) =>
    to24(hours ?? '', minutes ?? '', half),
  );
  const rest = text.replace(TIME, ' ');
  const full = [...rest.matchAll(HOUR)].map(([, hours, half]) => to24(hours ?? '', '00', half));
  return [...new Set([...exact, ...full])];
}

/** A moment of a session, now or after a change that waits for approval. */
type Moments = { startsAt: string | Date; endsAt: string | Date };

/**
 * What a message says about times and rooms that nobody has planned. A wrong room in an email sends
 * people to the wrong place, and a model that writes well can still be wrong.
 */
export function wrongFacts(
  text: string,
  { event, rooms, sessions }: Pick<Schedule, 'event' | 'rooms' | 'sessions'>,
  planned: readonly Moments[],
): string[] {
  const clock = (moment: string | Date) =>
    toLocal(new Date(moment).toISOString(), event.timezone).slice(11);
  const times = new Set(
    [...sessions, ...planned].flatMap(({ startsAt, endsAt }) => [clock(startsAt), clock(endsAt)]),
  );
  // "At 9:30" in the evening is 21:30, and people write it without saying so
  const isPlanned = (time: string) => {
    const [hours = '', minutes = ''] = time.split(':');
    return times.has(time) || times.has(`${two(Number(hours) + 12)}:${minutes}`);
  };
  const names = rooms.map(({ name }) => name.toLowerCase());
  const wrongRooms = [...text.matchAll(ROOM)]
    .map(([all]) => all)
    .filter((name) => !names.some((known) => known.includes(name.toLowerCase())));
  return [
    ...timesIn(text)
      .filter((time) => !isPlanned(time))
      .map((time) => `No session starts or ends at ${time}.`),
    ...new Set(wrongRooms.map((name) => `There is no room called ${name}.`)),
  ];
}
