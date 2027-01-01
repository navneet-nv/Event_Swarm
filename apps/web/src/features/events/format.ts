import type { Session } from '@elswarm/shared';

/** Times are always those of the event, not of the computer somebody looks at them with. */
export function formatDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(Date.parse(iso));
}

export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(Date.parse(iso));
}

/** Sessions arrive in order of time, so the days come out in order too. */
export function byDay(sessions: Session[], timeZone: string): [day: string, Session[]][] {
  const days = Map.groupBy(sessions, ({ startsAt }) => formatDay(startsAt, timeZone));
  return [...days];
}
