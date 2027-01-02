/** One entry of a calendar. */
export type Entry = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  place: string;
  isCancelled: boolean;
};

// RFC 5545, as far as calendars need it
const escape = (text: string) =>
  text
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll(/\r?\n/g, '\\n');
const moment = (date: Date) => `${date.toISOString().slice(0, 19).replaceAll(/[-:]/g, '')}Z`;
/** Lines are at most 75 bytes, and a longer one goes on after a space. Not in the middle of a letter. */
function fold(line: string): string {
  const parts: string[] = [];
  let part = '';
  for (const letter of line) {
    if (Buffer.byteLength(part + letter) > (parts.length === 0 ? 75 : 74)) {
      parts.push(part);
      part = '';
    }
    part += letter;
  }
  return [...parts, part].join('\r\n ');
}

/** What calendar programs read again and again, so that a moved session moves there as well. */
export function toCalendar(name: string, entries: readonly Entry[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EL Swarm//EN',
    `X-WR-CALNAME:${escape(name)}`,
    // A wish, which most programs follow as they like
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M',
    ...entries.flatMap(({ id, title, startsAt, endsAt, place, isCancelled }) => [
      'BEGIN:VEVENT',
      `UID:${id}@elswarm`,
      `DTSTAMP:${moment(now)}`,
      `DTSTART:${moment(startsAt)}`,
      `DTEND:${moment(endsAt)}`,
      `SUMMARY:${escape(title)}`,
      ...(place ? [`LOCATION:${escape(place)}`] : []),
      `STATUS:${isCancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
