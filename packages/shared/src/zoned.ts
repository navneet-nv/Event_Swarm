export function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Browsers still list some places under a name that nobody there uses any more. */
const NEW_NAMES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
};
const modern = (zone: string) => NEW_NAMES[zone] ?? zone;

/** Every time zone to choose from. */
export const timezones = () => [...new Set(Intl.supportedValuesOf('timeZone').map(modern))].sort();

/** The time zone of this computer. */
export const localTimezone = () => modern(Intl.DateTimeFormat().resolvedOptions().timeZone);

/** One for each time zone. Making one takes longer than using it a hundred times. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** How far the clocks of a time zone are ahead of UTC at this moment, in milliseconds. */
function offsetAt(time: number, timeZone: string): number {
  const parts = clockOf(timeZone).formatToParts(time);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return local - Math.floor(time / 1000) * 1000;
}

/** The moment as the clocks at the event show it: "2027-03-01T09:00". */
export function toLocal(iso: string, timeZone: string): string {
  const time = Date.parse(iso);
  return new Date(time + offsetAt(time, timeZone)).toISOString().slice(0, 16);
}

/**
 * The opposite: what somebody typed, as a moment. Returns null for text that is not a time, and for
 * the hour that is skipped when the clocks go forward.
 */
export function fromLocal(local: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const asUtc = Date.parse(`${local}Z`);
  if (Number.isNaN(asUtc)) return null;
  const first = asUtc - offsetAt(asUtc, timeZone);
  const iso = new Date(asUtc - offsetAt(first, timeZone)).toISOString();
  return toLocal(iso, timeZone) === local ? iso : null;
}
