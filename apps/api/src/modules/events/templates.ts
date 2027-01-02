import { fromLocal, toLocal, type CreateSession, type Template } from '@elswarm/shared';

/** `room` counts from 0. */
type Slot = {
  day: 'first' | 'every' | 'last';
  from: string;
  to: string;
  title: string;
  room: number;
};
const slot = (day: Slot['day'], from: string, to: string, title: string, room: number): Slot => ({
  day,
  from,
  to,
  title,
  room,
});

/**
 * A first schedule to change, not one to keep: every session is a draft, and nobody outside sees it. On an
 * event of one day, its first and its last day are the same, so those must fit together as well.
 */
export const PLANS: Record<Template, { rooms: string[]; slots: Slot[] }> = {
  hackathon: {
    rooms: ['Main hall', 'Work area', 'Foyer'],
    slots: [
      slot('first', '09:00', '10:00', 'Registration', 2),
      slot('first', '10:00', '10:45', 'Opening and rules', 0),
      slot('first', '11:00', '13:00', 'Work begins', 1),
      slot('every', '13:00', '14:00', 'Lunch', 2),
      slot('every', '14:00', '15:00', 'Mentors go around', 1),
      slot('last', '15:00', '15:30', 'Projects are handed in', 2),
      slot('last', '15:30', '17:00', 'Presentations to the judges', 0),
      slot('last', '17:30', '18:00', 'Results and prizes', 0),
    ],
  },
  conference: {
    rooms: ['Hall 1', 'Hall 2', 'Foyer'],
    slots: [
      slot('first', '09:00', '09:15', 'Welcome', 0),
      slot('every', '09:15', '10:00', 'Keynote', 0),
      slot('every', '10:15', '11:00', 'Talk A', 0),
      slot('every', '10:15', '11:00', 'Talk B', 1),
      slot('every', '11:00', '11:30', 'Coffee', 2),
      slot('every', '11:30', '12:15', 'Talk C', 0),
      slot('every', '11:30', '12:15', 'Talk D', 1),
      slot('every', '12:15', '13:30', 'Lunch', 2),
      slot('every', '13:30', '15:00', 'Panel', 0),
      slot('every', '13:30', '15:00', 'Workshop', 1),
      slot('last', '15:30', '16:00', 'Closing words', 0),
    ],
  },
  fest: {
    rooms: ['Main stage', 'Ground', 'Food court'],
    slots: [
      slot('first', '10:00', '11:00', 'Opening', 0),
      slot('every', '11:30', '13:00', 'Competitions', 1),
      slot('every', '13:00', '14:00', 'Lunch', 2),
      slot('every', '14:30', '16:30', 'Music and dance', 0),
      slot('last', '17:00', '17:45', 'Prizes', 0),
      slot('last', '18:30', '21:00', 'Closing show', 0),
    ],
  },
  workshop: {
    rooms: ['Room 1'],
    slots: [
      slot('every', '10:00', '10:30', 'Arrival and setting up', 0),
      slot('every', '10:30', '12:30', 'First part', 0),
      slot('every', '12:30', '13:30', 'Lunch', 0),
      slot('every', '13:30', '15:30', 'Second part', 0),
      slot('last', '15:30', '16:00', 'Questions and what comes next', 0),
    ],
  },
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** After that, a schedule of an exhibition or a term would only be in the way. */
const MAX_DAYS = 14;

type When = { startsAt: Date; endsAt: Date; timezone: string };
/** The days of an event as its own calendar shows them: "2027-03-01". */
function daysOf({ startsAt, endsAt, timezone }: When): string[] {
  const dayOf = (time: number) => toLocal(new Date(time).toISOString(), timezone).slice(0, 10);
  const [first, last] = [dayOf(+startsAt), dayOf(+endsAt - 1)];
  const count = Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS) + 1;
  const numbers = Array.from({ length: Math.min(count, MAX_DAYS) }, (_, at) => at);
  const days = numbers.map((at) => new Date(Date.parse(first) + at * DAY_MS).toISOString());
  return [...new Set([...days.map((day) => day.slice(0, 10)), last])];
}

export function planSessions(template: Template, when: When, roomIds: string[]): CreateSession[] {
  const days = daysOf(when);
  return days.flatMap((day, at) =>
    PLANS[template].slots
      .filter((one) => one.day === 'every' || at === (one.day === 'first' ? 0 : days.length - 1))
      .flatMap(({ from, to, title, room }) => {
        const startsAt = fromLocal(`${day}T${from}`, when.timezone);
        const endsAt = fromLocal(`${day}T${to}`, when.timezone);
        // An event that begins at noon has no morning
        if (!startsAt || !endsAt) return [];
        if (Date.parse(startsAt) < +when.startsAt || Date.parse(endsAt) > +when.endsAt) return [];
        const roomId = roomIds[room] ?? null;
        return [{ title, roomId, startsAt, endsAt, status: 'draft', people: [], audience: '' }];
      }),
  );
}
