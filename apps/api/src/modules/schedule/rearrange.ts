import type { WAY_AIMS } from '@elswarm/shared';

/**
 * Something is late, or a room is gone. This finds out what else has to move so that nothing is in two
 * places. It is a search and no model, so the same question always has the same answer, and every answer
 * is checked.
 */
export type Item = {
  id: string;
  /** In milliseconds, like the end. */
  start: number;
  end: number;
  roomId: string | null;
  people: readonly string[];
  /** It has begun, or somebody said that it must stay. */
  isFixed: boolean;
};
export type Place = { start: number; roomId: string | null };
export type Rooms = readonly { id: string; seats: number | null }[];
/** What counts most. The rest decides between equals. */
export type Aim = (typeof WAY_AIMS)[number];

export type Question = {
  items: readonly Item[];
  rooms: Rooms;
  /** The one that has to go somewhere else. */
  wanted: { id: string } & Place;
  /** Nothing may go on for longer than this. */
  latestEnd: number;
  aim: Aim;
};
export type Plan = {
  /** Only what moves, with the wanted one. In order of its new time. */
  moves: ReadonlyMap<string, Place>;
  delayMs: number;
  roomChanges: number;
};

/** Enough for a full day of a large conference, and a second of work at most. */
const MAX_STEPS = 20_000;
const MAX_ROOMS_TRIED = 4;

type Placed = Item & { isMoved: boolean };
const overlaps = (a: Placed, b: Placed) => a.start < b.end && b.start < a.end;
const collides = (a: Placed, b: Placed) =>
  overlaps(a, b) &&
  ((a.roomId !== null && a.roomId === b.roomId) ||
    a.people.some((person) => b.people.includes(person)));

const costOf = (aim: Aim, { moves, delayMs, roomChanges }: Plan): number[] =>
  aim === 'fewest' ? [moves.size, delayMs, roomChanges] : [delayMs, moves.size, roomChanges];
function compare(a: readonly number[], b: readonly number[]): number {
  for (const [at, value] of a.entries()) {
    const difference = value - (b[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Gives back what costs least. Equal ones come out in the order in which they went in. */
function createQueue<T>() {
  type Entry = { cost: number[]; n: number; value: T };
  const heap: Entry[] = [];
  let count = 0;
  const isBefore = (a: Entry, b: Entry) => (compare(a.cost, b.cost) || a.n - b.n) < 0;
  const swap = (a: number, b: number) => {
    [heap[a], heap[b]] = [heap[b] as Entry, heap[a] as Entry];
  };
  return {
    push(cost: number[], value: T) {
      heap.push({ cost, n: count++, value });
      for (let at = heap.length - 1; at > 0;) {
        const parent = (at - 1) >> 1;
        if (!isBefore(heap[at] as Entry, heap[parent] as Entry)) break;
        swap(at, parent);
        at = parent;
      }
    },
    pop(): T | undefined {
      const [first] = heap;
      const last = heap.pop();
      if (!first || !last) return undefined;
      if (heap.length > 0) {
        heap[0] = last;
        for (let at = 0; ;) {
          const [left, right] = [2 * at + 1, 2 * at + 2];
          let least = at;
          if (left < heap.length && isBefore(heap[left] as Entry, heap[least] as Entry))
            least = left;
          if (right < heap.length && isBefore(heap[right] as Entry, heap[least] as Entry))
            least = right;
          if (least === at) break;
          swap(at, least);
          at = least;
        }
      }
      return first.value;
    },
  };
}

/** null when there is no way, or none that this many steps find. */
export function rearrange({ items, rooms, wanted, latestEnd, aim }: Question): Plan | null {
  const byId = new Map(items.map((item) => [item.id, item]));
  const target = byId.get(wanted.id);
  if (!target) return null;
  const seats = new Map(rooms.map((room) => [room.id, room.seats]));
  const mayChangeRooms = aim !== 'same_rooms';

  const placed = (moves: Plan['moves'], item: Item): Placed => {
    const place = moves.get(item.id);
    if (!place) return { ...item, isMoved: false };
    const end = place.start + item.end - item.start;
    return { ...item, ...place, end, isMoved: true };
  };
  const planOf = (moves: Map<string, Place>): Plan => {
    let delayMs = 0;
    let roomChanges = 0;
    for (const [id, { start, roomId }] of moves) {
      const before = byId.get(id);
      if (!before) continue;
      delayMs += Math.abs(start - before.start);
      if (roomId !== before.roomId) roomChanges += 1;
    }
    return { moves, delayMs, roomChanges };
  };
  /** The first two that are in each other's way. What nobody has moved was fine before. */
  const firstCollision = (moves: Plan['moves']): [Placed, Placed] | null => {
    const all = items.map((item) => placed(moves, item));
    const moved = all.filter(({ isMoved }) => isMoved).toSorted((a, b) => a.start - b.start);
    for (const one of moved) {
      for (const other of all) {
        if (other.id !== one.id && collides(one, other)) return [one, other];
      }
    }
    return null;
  };
  /** Other rooms that are free then, and not smaller. The one that fits best comes first. */
  const freeRooms = (moves: Plan['moves'], item: Placed): string[] => {
    if (!mayChangeRooms || item.roomId === null) return [];
    const needed = seats.get(byId.get(item.id)?.roomId ?? '') ?? 0;
    const all = items.map((one) => placed(moves, one));
    return rooms
      .filter((room) => room.id !== item.roomId && (room.seats ?? Infinity) >= needed)
      .filter(
        ({ id }) =>
          !all.some((one) => one.id !== item.id && one.roomId === id && overlaps(one, item)),
      )
      .toSorted((a, b) => (a.seats ?? Infinity) - (b.seats ?? Infinity))
      .slice(0, MAX_ROOMS_TRIED)
      .map(({ id }) => id);
  };

  const queue = createQueue<Map<string, Place>>();
  const seen = new Set<string>();
  const offer = (moves: Map<string, Place>) => {
    for (const item of moves.keys()) {
      const { start, end } = placed(moves, byId.get(item) as Item);
      const before = byId.get(item) as Item;
      // Nobody is told a time and then finds out that it was earlier. Only the wanted one may be.
      if (end > latestEnd || (item !== wanted.id && start < before.start)) return;
    }
    const key = [...moves]
      .map(([id, { start, roomId }]) => `${id}@${start}/${roomId ?? ''}`)
      .toSorted()
      .join(' ');
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(costOf(aim, planOf(moves)), moves);
  };

  const begin = new Map([[wanted.id, { start: wanted.start, roomId: wanted.roomId }]]);
  offer(begin);
  // The wanted one may find a place of its own, which saves everybody else from moving
  for (const roomId of freeRooms(begin, placed(begin, target))) {
    offer(new Map([[wanted.id, { start: wanted.start, roomId }]]));
  }

  for (let step = 0; step < MAX_STEPS; step += 1) {
    const moves = queue.pop();
    if (!moves) return null;
    const collision = firstCollision(moves);
    if (!collision) {
      const inOrder = [...moves].toSorted(([, a], [, b]) => a.start - b.start);
      return planOf(new Map(inOrder));
    }
    const [one, other] = collision;
    for (const [mover, stays] of [
      [other, one],
      [one, other],
    ] as const) {
      if (mover.isFixed || mover.id === wanted.id) continue;
      // Behind what is in the way, in its own room
      offer(new Map(moves).set(mover.id, { start: stays.end, roomId: mover.roomId }));
      for (const roomId of freeRooms(moves, mover)) {
        offer(new Map(moves).set(mover.id, { start: mover.start, roomId }));
      }
    }
  }
  return null;
}
