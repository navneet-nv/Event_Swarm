import { describe, expect, it } from 'vitest';
import { WAY_AIMS } from '@elswarm/shared';
import {
  rearrange,
  type Item,
  type Plan,
  type Question,
} from '../src/modules/schedule/rearrange.ts';

const MINUTE = 60_000;
const at = (time: string) => Date.parse(`2035-03-01T${time}:00Z`);
const item = (id: string, from: string, to: string, changes: Partial<Item> = {}): Item => ({
  id,
  start: at(from),
  end: at(to),
  roomId: 'A',
  people: [],
  isFixed: false,
  ...changes,
});
const rooms = [
  { id: 'A', seats: 100 },
  { id: 'B', seats: 120 },
  { id: 'small', seats: 20 },
];
const ask = (items: Item[], wanted: Question['wanted'], more: Partial<Question> = {}) =>
  rearrange({ items, rooms, wanted, latestEnd: at('20:00'), aim: 'fewest', ...more });
const shown = (plan: Plan | null) =>
  plan &&
  Object.fromEntries(
    [...plan.moves].map(([id, { start, roomId }]) => [
      id,
      `${new Date(start).toISOString().slice(11, 16)} ${roomId ?? '-'}`,
    ]),
  );

describe('a late session', () => {
  const day = [
    item('keynote', '09:00', '10:00'),
    item('talk', '10:00', '11:00'),
    item('panel', '11:00', '12:00'),
    item('lunch', '12:00', '13:00', { isFixed: true }),
    item('demo', '09:30', '10:30', { roomId: 'B' }),
  ];
  const late = { id: 'keynote', start: at('09:30'), roomId: 'A' };

  it('has an answer for each thing that can matter', () => {
    // The next talk goes to the other hall as soon as that is free, and everything after it stays
    expect(shown(ask(day, late))).toEqual({ keynote: '09:30 A', talk: '10:30 B' });
    // In the same rooms the panel would run into lunch, which cannot move. So it comes after that.
    expect(shown(ask(day, late, { aim: 'same_rooms' }))).toEqual({
      keynote: '09:30 A',
      talk: '10:30 A',
      panel: '13:00 A',
    });
    const without = day.map((one) => ({ ...one, isFixed: false }));
    expect(shown(ask(without, late, { aim: 'same_rooms' }))).toEqual({
      keynote: '09:30 A',
      talk: '10:30 A',
      panel: '11:30 A',
      lunch: '12:30 A',
    });
  });

  it('goes to a free room by itself when that saves the others from moving', () => {
    const [keynote, talk] = day as [Item, Item];
    expect(shown(ask([keynote, talk], late))).toEqual({ keynote: '09:30 B' });
    // Not into one that is too small for its people
    const noB = rooms.filter(({ id }) => id !== 'B');
    expect(shown(ask([keynote, talk], late, { rooms: noB }))).toEqual({
      keynote: '09:30 A',
      talk: '10:30 A',
    });
  });

  it('does not put a speaker into two places', () => {
    const list = [
      item('keynote', '09:00', '10:00', { people: ['maya'] }),
      item('panel', '10:00', '11:00', { roomId: 'B', people: ['maya'] }),
    ];
    expect(shown(ask(list, late))).toEqual({ keynote: '09:30 A', panel: '10:30 B' });
  });

  it('gives up when the day is over, or when what stays is in the way', () => {
    const [keynote, talk] = day as [Item, Item];
    const fixed = { ...talk, isFixed: true };
    const only = rooms.slice(0, 1);
    expect(ask([keynote, fixed], late, { rooms: only })).toBeNull();
    expect(ask([keynote, talk], late, { rooms: only, latestEnd: at('11:00') })).toBeNull();
    expect(ask([keynote, talk], late, { rooms: only, latestEnd: at('11:30') })).not.toBeNull();
  });
});

/** A number generator that always gives the same numbers, so that a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * max);
  };
}
/** A day without clashes: each new session only goes where it fits. */
function makeDay(random: (max: number) => number, sessions: number, roomCount: number) {
  const list: Item[] = [];
  for (let n = 0; n < sessions; n += 1) {
    const start = at('08:00') + random(40) * 15 * MINUTE;
    const end = start + (1 + random(6)) * 15 * MINUTE;
    const roomId = `room-${random(roomCount)}`;
    const people = [`person-${random(sessions)}`];
    const fits = list.every(
      (one) =>
        one.end <= start ||
        end <= one.start ||
        (one.roomId !== roomId && !one.people.includes(people[0] ?? '')),
    );
    if (fits) list.push({ id: `s${n}`, start, end, roomId, people, isFixed: random(8) === 0 });
  }
  return list;
}
function check(question: Question, { moves }: Plan) {
  const after = question.items.map((one) => {
    const place = moves.get(one.id);
    return place ? { ...one, ...place, end: place.start + one.end - one.start } : one;
  });
  for (const [at1, a] of after.entries()) {
    for (const b of after.slice(at1 + 1)) {
      if (a.start >= b.end || b.start >= a.end) continue;
      expect(a.roomId === b.roomId, `${a.id} and ${b.id} are in one room`).toBe(false);
      expect(
        a.people.some((person) => b.people.includes(person)),
        `${a.id} and ${b.id} share somebody`,
      ).toBe(false);
    }
  }
  for (const one of question.items) {
    const place = moves.get(one.id);
    if (!place) continue;
    expect(one.isFixed && one.id !== question.wanted.id, `${one.id} had to stay`).toBe(false);
    expect(place.start + one.end - one.start).toBeLessThanOrEqual(question.latestEnd);
    if (question.aim === 'same_rooms') expect(place.roomId).toBe(one.roomId);
  }
  expect(moves.get(question.wanted.id)?.start).toBe(question.wanted.start);
}

describe('any day', () => {
  it('500 made by chance: never a clash, and never moves what has to stay', () => {
    let found = 0;
    for (let seed = 1; seed <= 500; seed += 1) {
      const random = randomFrom(seed * 7919);
      const roomCount = 2 + random(5);
      const items = makeDay(random, 6 + random(30), roomCount);
      const target = items[random(items.length)];
      if (!target) continue;
      const question: Question = {
        items,
        rooms: Array.from({ length: roomCount }, (_, n) => ({ id: `room-${n}`, seats: 50 + n })),
        wanted: {
          id: target.id,
          start: target.start + (1 + random(6)) * 15 * MINUTE,
          roomId: target.roomId,
        },
        latestEnd: at('21:00'),
        aim: WAY_AIMS[seed % 3] ?? 'fewest',
      };
      const plan = rearrange(question);
      if (!plan) continue;
      found += 1;
      check(question, plan);
      // The same question has the same answer
      expect([...(rearrange(question)?.moves ?? [])]).toEqual([...plan.moves]);
    }
    expect(found).toBeGreaterThan(350);
  }, 60_000);

  it('150 sessions in 12 rooms take less than 5 seconds for all three', () => {
    const random = randomFrom(42);
    const items = makeDay(random, 3000, 12).slice(0, 150);
    expect(items.length).toBe(150);
    const target = items.toSorted((a, b) => a.start - b.start)[0] as Item;
    const begin = performance.now();
    for (const aim of WAY_AIMS) {
      const question: Question = {
        items: items.map((one) => ({ ...one, isFixed: false })),
        rooms: Array.from({ length: 12 }, (_, n) => ({ id: `room-${n}`, seats: 50 })),
        wanted: { id: target.id, start: target.start + 45 * MINUTE, roomId: target.roomId },
        latestEnd: at('23:00'),
        aim,
      };
      const plan = rearrange(question);
      if (plan) check(question, plan);
    }
    expect(performance.now() - begin).toBeLessThan(5000);
  }, 30_000);
});
