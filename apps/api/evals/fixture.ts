import type { OrgContext } from '../src/middleware/require-org.ts';
import * as events from '../src/modules/events/event.service.ts';
import { createOrganization } from '../src/modules/organizations/organization.service.ts';
import * as people from '../src/modules/people/person.service.ts';
import { createSession } from '../src/modules/schedule/schedule.service.ts';
import { upsertByClerkUserId } from '../src/modules/users/user.repo.ts';

/** The event that every case is about: two days, four rooms, eleven sessions. Three are workshops. */
export const SESSIONS = {
  keynote: ['Opening keynote', 1, '09:00', '10:00', 'Hall A', 'Dr. Maya Patel'],
  git: ['Git workshop', 1, '10:30', '12:00', 'Lab 1', 'Ben Thomas'],
  ai: ['AI workshop', 1, '10:30', '12:00', 'Hall B', 'Asha Verma'],
  lunch: ['Lunch', 1, '12:00', '13:00', 'Canteen', null],
  robotics: ['Robotics workshop', 1, '14:00', '15:30', 'Lab 1', 'Sunita Devi'],
  careers: ['Careers panel', 1, '16:00', '17:00', 'Hall A', 'Rahul Kumar'],
  breakfast: ['Breakfast', 2, '08:00', '09:00', 'Canteen', null],
  demo: ['Demo round', 2, '09:30', '12:00', 'Hall A', null],
  judging: ['Judging', 2, '12:00', '13:30', 'Hall B', 'Dr. Maya Patel'],
  closing: ['Closing ceremony', 2, '15:00', '16:00', 'Hall A', 'Asha Verma'],
  music: ['Music night', 2, '18:00', '20:00', 'Hall A', null],
} as const satisfies Record<
  string,
  readonly [string, 1 | 2, string, string, string, string | null]
>;
export type SessionKey = keyof typeof SESSIONS;

const ROOMS = { 'Hall A': 300, 'Hall B': 120, 'Lab 1': 40, Canteen: 200 };
export const DAYS = { 1: '2035-03-01', 2: '2035-03-02' } as const;
export const moment = (day: 1 | 2, time: string) => `${DAYS[day]}T${time}:00+05:30`;

/** A new organisation with this event. Each case gets its own, so none sees what another did. */
export async function makeEvent(
  name: string,
  {
    extraTitle,
    email = 'evals@example.test',
  }: { extraTitle?: string | undefined; email?: string } = {},
) {
  const user = await upsertByClerkUserId(email, { email, name: email.split('@')[0] ?? email });
  const { id } = await createOrganization(user.id, { name });
  const org: OrgContext = { id, role: 'owner', userId: user.id };
  const event = await events.createEvent(org, {
    name: 'Demo Fest',
    timezone: 'Asia/Kolkata',
    startsAt: moment(1, '08:00'),
    endsAt: moment(2, '21:00'),
  });
  const rooms = new Map<string, string>();
  for (const [room, capacity] of Object.entries(ROOMS)) {
    rooms.set(room, (await events.createRoom(org, event.id, { name: room, capacity })).id);
  }
  const persons = new Map<string, string>();
  const ids = {} as Record<SessionKey, string>;
  for (const [key, [title, day, start, end, room, speaker]] of Object.entries(SESSIONS)) {
    if (speaker && !persons.has(speaker)) {
      const email = `${speaker.toLowerCase().replaceAll(/\W+/g, '.')}@example.test`;
      // Numbers that nobody has: 555 01xx is kept free for examples
      const phone = `+1 415 555 01${String(persons.size + 10)}`;
      const person = await people.createPerson(org, { name: speaker, email, phone });
      persons.set(speaker, person.id);
    }
    const personId = speaker && persons.get(speaker);
    const session = await createSession(org, event.id, {
      title,
      roomId: rooms.get(room) ?? null,
      startsAt: moment(day, start),
      endsAt: moment(day, end),
      status: 'published',
      people: personId ? [{ personId, part: 'speaker' }] : [],
      audience: '',
    });
    ids[key as SessionKey] = session.id;
  }
  if (extraTitle) {
    await createSession(org, event.id, {
      title: extraTitle,
      roomId: null,
      startsAt: moment(1, '17:30'),
      endsAt: moment(1, '18:00'),
      status: 'published',
      people: [],
      audience: '',
    });
  }
  return { org, eventId: event.id, ids };
}
