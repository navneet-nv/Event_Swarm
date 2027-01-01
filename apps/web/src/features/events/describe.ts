import type { Event, Room, SessionContent } from '@elswarm/shared';
import { formatDay, formatTime } from './format';

/** A session in one line, as it was or as it would be. */
export function describe(
  content: SessionContent | null,
  { timezone }: Event,
  rooms: Room[],
): string {
  if (!content) return 'Not there';
  const { title, startsAt, endsAt, roomId, people, status } = content;
  const room =
    rooms.find(({ id }) => id === roomId)?.name ?? (roomId ? 'A deleted room' : 'No room');
  return [
    title,
    `${formatDay(startsAt, timezone)}, ${formatTime(startsAt, timezone)}–${formatTime(endsAt, timezone)}`,
    room,
    people.map(({ name }) => name).join(', '),
    status,
  ]
    .filter(Boolean)
    .join(' · ');
}
