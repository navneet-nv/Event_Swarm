import type { Session } from '@elswarm/shared';

/** Keeps one for each time zone, because a schedule needs hundreds and making one is slow. */
function formatter(options: Intl.DateTimeFormatOptions) {
  const made = new Map<string, Intl.DateTimeFormat>();
  return (iso: string, timeZone: string): string => {
    const known = made.get(timeZone) ?? new Intl.DateTimeFormat('en-GB', { ...options, timeZone });
    made.set(timeZone, known);
    return known.format(Date.parse(iso));
  };
}

/** Times are always those of the event, not of the computer somebody looks at them with. */
export const formatDay = formatter({ weekday: 'long', day: 'numeric', month: 'long' });
export const formatTime = formatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Sessions arrive in order of time, so the days come out in order too. */
export function byDay(sessions: Session[], timeZone: string): [day: string, Session[]][] {
  const days = Map.groupBy(sessions, ({ startsAt }) => formatDay(startsAt, timeZone));
  return [...days];
}
