import { toLocal, type CallResult, type Problem } from '@elswarm/shared';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Everything that the rules look at, as it is at one moment. */
export type Situation = {
  now: Date;
  timezone: string;
  startsAt: Date;
  endsAt: Date;
  sessions: {
    id: string;
    title: string;
    status: 'draft' | 'published' | 'cancelled';
    startsAt: Date;
    endsAt: Date;
    room: string | null;
    /** `isHere` is null for somebody without a ticket, whom nobody can check in. */
    people: { name: string; isHere: boolean | null }[];
  }[];
  /** Suggestions that nobody has decided about. */
  waiting: { id: string; since: Date }[];
  calls: { id: string; name: string; result: CallResult | null; note: string | null; wasReached: boolean }[]; // prettier-ignore
  undelivered: { id: string; subject: string; count: number }[];
  doors: { id: string; name: string; lastSeenAt: Date | null; letIn: number }[];
  issues: { id: string; title: string; place: string; isUrgent: boolean; since: Date }[];
  openQuestions: number;
};
type Found = Omit<Problem, 'seenBy'>;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** Before the event there is time to sleep over something. */
const WATCH_BEFORE_MS = 24 * HOUR_MS;

/**
 * Finds what needs somebody. Rules in code: each can be read, tested and trusted to say the same thing
 * tomorrow. The assistant gets this list, but does not make it.
 */
export function findProblems(situation: Situation): Found[] {
  const { now, timezone, startsAt, endsAt } = situation;
  const isOn = now >= startsAt && now <= endsAt;
  if (+now < +startsAt - WATCH_BEFORE_MS || now > endsAt) return [];
  const clock = (moment: Date) => toLocal(moment.toISOString(), timezone).slice(11);
  const age = (since: Date) => +now - +since;
  const found: Found[] = [];
  const add = (key: string, problem: Omit<Found, 'key'>) => found.push({ key, ...problem });

  for (const { id, title, status, room, people, ...times } of situation.sessions) {
    const ahead = +times.startsAt - +now;
    if (status === 'cancelled' || ahead < 0 || ahead > WATCH_BEFORE_MS) continue;
    const start = clock(times.startsAt);
    if (status === 'published' && !room) {
      add(`room:${id}:${start}`, {
        urgency: ahead <= HOUR_MS ? 'now' : 'soon',
        text: `“${title}” starts at ${start} and has no room.`,
        ask: `Which rooms are free when “${title}” is on? Put it into the best one.`,
        page: '',
      });
    }
    if (status === 'draft' && ahead <= 3 * HOUR_MS) {
      add(`draft:${id}:${start}`, {
        urgency: 'soon',
        text: `“${title}” would start at ${start}, but it is still a draft. Visitors do not see it.`,
        ask: `Publish “${title}”.`,
        page: '',
      });
    }
    const missing = people.filter(({ isHere }) => isHere === false).map(({ name }) => name);
    if (status === 'published' && ahead <= 30 * MINUTE_MS && missing.length > 0) {
      add(`missing:${id}:${missing.join(',')}`, {
        urgency: 'now',
        text: `“${title}” starts at ${start}, and ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not here yet.`,
        ask: `Call the people of “${title}” and ask whether they will be here at ${start}.`,
        page: 'calls',
      });
    }
  }

  for (const { id, title, place, isUrgent, since } of situation.issues) {
    if (!isUrgent && age(since) < 30 * MINUTE_MS) continue;
    const where = place && ` (${place})`;
    add(`issue:${id}${isUrgent ? '' : ':old'}`, {
      urgency: isUrgent ? 'now' : 'soon',
      text: isUrgent ? `${title}${where}` : `Open for more than half an hour: ${title}${where}`,
      ask: null,
      page: 'live',
    });
  }

  for (const { id, name, result, note, wasReached } of situation.calls) {
    const more = note ? ` ${note}` : '';
    if (!wasReached) {
      add(`call:${id}`, {
        urgency: 'soon',
        text: `${name} did not answer the phone.`,
        ask: null,
        page: 'calls',
      });
    } else if (result === 'no' || result === 'other' || result === 'later') {
      const said = { no: 'said no', other: 'had another answer', later: 'wants to be called later' }[result]; // prettier-ignore
      add(`call:${id}`, {
        urgency: result === 'no' ? 'now' : 'soon',
        text: `On the phone, ${name} ${said}.${more}`,
        ask: null,
        page: 'calls',
      });
    }
  }

  const old = situation.waiting.filter(({ since }) => age(since) > 15 * MINUTE_MS);
  if (isOn && old.length > 0) {
    add(`waiting:${old.map(({ id }) => id).join(',')}`.slice(0, 200), {
      urgency: 'soon',
      text: `${plural(old.length, 'suggestion waits', 'suggestions wait')} for a decision, since ${clock(old.reduce((first, { since }) => (since < first ? since : first), now))}.`,
      ask: null,
      page: 'proposals',
    });
  }
  for (const { id, subject, count } of situation.undelivered) {
    add(`undelivered:${id}:${count}`, {
      urgency: 'note',
      // Of some we only know that nobody has told us that it arrived
      text: `“${subject}” may not have reached ${plural(count, 'person', 'people')}.`,
      ask: null,
      page: 'messages',
    });
  }
  for (const { id, name, lastSeenAt, letIn } of situation.doors) {
    // One that has let nobody in may simply not be used yet
    if (!isOn || letIn === 0 || !lastSeenAt || age(lastSeenAt) < 10 * MINUTE_MS) continue;
    add(`door:${id}:${clock(lastSeenAt)}`, {
      urgency: 'soon',
      text: `The phone at “${name}” was last heard of at ${clock(lastSeenAt)}. It may have no internet or an empty battery.`,
      ask: null,
      page: 'check-in',
    });
  }
  if (situation.openQuestions >= 3) {
    add(`questions:${situation.openQuestions}`, {
      urgency: 'note',
      text: `Visitors have ${situation.openQuestions} questions that the helpline cannot answer.`,
      ask: null,
      page: 'helpline',
    });
  }
  const order = ['now', 'soon', 'note'];
  return found.toSorted((a, b) => order.indexOf(a.urgency) - order.indexOf(b.urgency));
}
