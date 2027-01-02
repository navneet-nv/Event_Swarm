import { formatPaise, fromLocal, toLocal, type Permission, type Ways } from '@elswarm/shared';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors.ts';
import { listProposals, propose } from '../modules/approvals/proposal.service.ts';
import { readBudget } from '../modules/money/money.service.ts';
import * as people from '../modules/people/person.repo.ts';
import { readLive } from '../modules/watch/watch.service.ts';
import type { SessionDoc } from '../modules/schedule/schedule.models.ts';
import { findWays } from '../modules/schedule/ways.service.ts';
import {
  loadSchedule,
  requireRoom,
  requireSession,
  type AgentContext,
  type Schedule,
} from './context.ts';
import { wrongFacts } from './facts.ts';

/**
 * There are two kinds of tools. "read" returns facts. "propose" creates a proposal, which a person has
 * to approve. There is no third kind, so an agent cannot do anything by itself.
 */
export type Tool = {
  name: string;
  kind: 'read' | 'propose';
  /** For people, while it runs. */
  label: string;
  /** For the model. */
  description: string;
  allow: Permission;
  input: z.ZodType;
  run: (context: AgentContext, input: unknown) => Promise<ToolResult>;
};
export type ToolResult = { result: unknown; proposalId?: string };

export function tool<Input extends z.ZodType>(
  definition: Omit<Tool, 'input' | 'run'> & {
    input: Input;
    run: (context: AgentContext, input: z.output<Input>) => Promise<ToolResult>;
  },
): Tool {
  return {
    ...definition,
    run: (context, input) => definition.run(context, definition.input.parse(input)),
  };
}

const MAX_LINES = 25;
const day = z.iso.date('Write a day like 2027-03-01');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write a time like 09:30');
const sessionId = z.string().describe('The id from find_sessions or from the schedule');

const overlaps = (a: Pick<SessionDoc, 'startsAt' | 'endsAt'>, b: typeof a) =>
  a.startsAt < b.endsAt && b.startsAt < a.endsAt;
const includes = (text: string | null, part: string) =>
  text?.toLowerCase().includes(part.trim().toLowerCase()) ?? false;

function momentOf({ event }: Schedule, onDay: string, at: string): string {
  const moment = fromLocal(`${onDay}T${at}`, event.timezone);
  if (!moment) throw badRequest(`${onDay} ${at} does not exist there, because the clocks change.`);
  return moment;
}

const findSessions = tool({
  name: 'find_sessions',
  kind: 'read',
  label: 'Looks at the schedule',
  description:
    'Finds sessions of this event. Give null for what does not matter. Returns their ids, times, rooms and people.',
  allow: 'event:view',
  input: z.strictObject({
    text: z.string().nullable().describe('A word from the title or from who it is for'),
    day: day.nullable(),
    room: z.string().nullable(),
    person: z.string().nullable().describe('A part of a name'),
  }),
  async run(context, { text, day: onDay, room, person }) {
    const schedule = await loadSchedule(context);
    const found = schedule.sessions.filter((doc) => {
      const line = schedule.line(doc);
      return (
        (!text || includes(line.title, text) || includes(doc.audience, text)) &&
        (!onDay || line.day === onDay) &&
        (!room || includes(line.room, room)) &&
        (!person || line.people.some((name) => includes(name, person)))
      );
    });
    return {
      result: {
        count: found.length,
        sessions: found.slice(0, MAX_LINES).map(schedule.line),
        ...(found.length > MAX_LINES && { note: `Only the first ${MAX_LINES} are listed` }),
      },
    };
  },
});

const freeRooms = tool({
  name: 'find_free_rooms',
  kind: 'read',
  label: 'Looks for free rooms',
  description: 'Finds the rooms that no published session uses in this time.',
  allow: 'event:view',
  input: z.strictObject({ day, start: time, end: time }),
  async run(context, { day: onDay, start, end }) {
    const schedule = await loadSchedule(context);
    const wanted = {
      startsAt: new Date(momentOf(schedule, onDay, start)),
      endsAt: new Date(momentOf(schedule, onDay, end)),
    };
    if (wanted.endsAt <= wanted.startsAt) throw badRequest('The end must be after the start.');
    const taken = schedule.sessions.filter(
      (doc) => doc.status === 'published' && overlaps(doc, wanted),
    );
    const isFree = (id: string) => !taken.some(({ roomId }) => roomId?.toString() === id);
    const free = schedule.rooms.filter(({ _id }) => isFree(_id.toString()));
    return { result: { free: free.map(({ name, capacity }) => ({ name, seats: capacity })) } };
  },
});

const findClashes = tool({
  name: 'find_clashes',
  kind: 'read',
  label: 'Checks the schedule for clashes',
  description:
    'Finds sessions, drafts too, that need the same room or the same person at the same time.',
  allow: 'event:view',
  input: z.strictObject({}),
  async run(context) {
    const schedule = await loadSchedule(context);
    const active = schedule.sessions.filter(({ status }) => status !== 'cancelled');
    const clashes = active.flatMap((a, at) =>
      active.slice(at + 1).flatMap((b) => {
        if (!overlaps(a, b)) return [];
        const inA = new Set(a.people.map(({ personId }) => personId.toString()));
        const both = b.people.filter(({ personId }) => inA.has(personId.toString()));
        const isSameRoom = a.roomId !== null && a.roomId.toString() === b.roomId?.toString();
        if (both.length === 0 && !isSameRoom) return [];
        return [
          {
            sessions: [schedule.line(a), schedule.line(b)],
            sameRoom: isSameRoom,
            samePeople: schedule.line({ ...b, people: both }).people,
          },
        ];
      }),
    );
    return { result: { count: clashes.length, clashes: clashes.slice(0, 10) } };
  },
});

const findProblemsNow = tool({
  name: 'find_problems',
  kind: 'read',
  label: 'Looks for problems',
  description:
    'Lists what needs somebody at this moment: sessions without a room, people who are not here yet, calls that were answered with no, reported issues and so on. It works from one day before the event until its end. Use it when somebody asks how things are going or what to look after.',
  allow: 'event:edit',
  input: z.strictObject({}),
  async run({ org, eventId }) {
    const { problems, now, next } = await readLive(org, eventId);
    return {
      result: {
        onNow: now.map(({ title }) => title),
        next: next.map(({ title }) => title),
        count: problems.length,
        problems: problems
          .slice(0, 15)
          .map(({ text, urgency, seenBy }) => ({ urgency, text, looksAfterIt: seenBy })),
      },
    };
  },
});

const change = z.strictObject({
  session: sessionId,
  shiftMinutes: z
    .number()
    .int()
    .min(-1440)
    .max(1440)
    .nullable()
    .describe(
      'Moves start and end. Use this when something is late or early: 30 is half an hour later',
    ),
  day: day.nullable(),
  start: time
    .nullable()
    .describe('A new start. Without an end, the session stays as long as it is'),
  end: time.nullable(),
  room: z.string().nullable().describe('The name of another room'),
  status: z.enum(['draft', 'published', 'cancelled']).nullable(),
  title: z.string().max(300).nullable(),
});

/** What one change means in real times. Code does this, because models are bad at clocks. */
function toSet(schedule: Schedule, doc: SessionDoc, input: z.output<typeof change>) {
  const { shiftMinutes, day: onDay, start, end, room, status, title } = input;
  const movesTo = onDay ?? start ?? end;
  if (shiftMinutes !== null && movesTo !== null) {
    throw badRequest('Use shiftMinutes, or a day and times, but not both.');
  }
  const line = schedule.line(doc);
  const length = +doc.endsAt - +doc.startsAt;
  let times = {};
  if (shiftMinutes !== null) {
    const shifted = (moment: Date) => new Date(+moment + shiftMinutes * 60_000).toISOString();
    times = { startsAt: shifted(doc.startsAt), endsAt: shifted(doc.endsAt) };
  } else if (movesTo !== null) {
    const startsAt = momentOf(schedule, onDay ?? line.day, start ?? line.start);
    const endsAt = end
      ? momentOf(schedule, onDay ?? line.day, end)
      : new Date(Date.parse(startsAt) + length).toISOString();
    times = { startsAt, endsAt };
  }
  const set = {
    ...times,
    ...(room !== null && { roomId: requireRoom(schedule, room)._id.toString() }),
    ...(status !== null && { status }),
    ...(title !== null && { title }),
  };
  if (Object.keys(set).length === 0) throw badRequest(`Nothing would change in ${line.title}.`);
  return set;
}

const reason = z.string().max(500).describe('Why, in one sentence, for the person who decides');

async function proposeChanges(
  context: AgentContext,
  schedule: Schedule,
  changes: unknown[],
  why: string,
): Promise<ToolResult> {
  const { event } = schedule;
  const proposal = await propose(
    context.org,
    {
      eventId: context.eventId,
      action: {
        kind: 'schedule.apply_changes',
        scheduleVersion: event.scheduleVersion,
        changes: changes as never,
      },
      reason: why,
    },
    `agent:${context.agent}`,
  );
  const { preview } = proposal;
  if (preview.kind !== 'schedule.apply_changes') throw new Error('A preview of another kind');
  const clock = (iso: string) => toLocal(iso, event.timezone).replace('T', ' ');
  const say = (content: (typeof preview.changes)[number]['after']) =>
    content &&
    `${content.title}, ${clock(content.startsAt)} to ${clock(content.endsAt).slice(11)}, ${content.status}`;
  return {
    proposalId: proposal.id,
    result: {
      status: 'waiting for approval, nothing has changed yet',
      changes: preview.changes.map(({ before, after }) => ({
        before: say(before),
        after: say(after),
      })),
    },
  };
}

const proposeScheduleChanges = tool({
  name: 'propose_schedule_changes',
  kind: 'propose',
  label: 'Prepares a change for approval',
  description:
    'Prepares changes to existing sessions. A person has to approve them before anything happens. Put everything that belongs together into one call. Give null for what stays as it is.',
  allow: 'agents:ask',
  input: z.strictObject({ changes: z.array(change).min(1).max(50), reason }),
  async run(context, { changes, reason: why }) {
    const schedule = await loadSchedule(context);
    const list = changes.map((input) => {
      const doc = requireSession(schedule, input.session);
      return { do: 'change', sessionId: doc._id.toString(), set: toSet(schedule, doc, input) };
    });
    return proposeChanges(context, schedule, list, why);
  },
});

/** What the question is about, the same for asking and for choosing. */
const wayInput = {
  session: sessionId,
  shiftMinutes: z
    .number()
    .int()
    .min(5)
    .max(600)
    .nullable()
    .describe('How much later it can begin. null when a time is given'),
  start: time.nullable().describe('When it can begin. null when shiftMinutes is given'),
  room: z.string().nullable().describe('Another room that it has to go to. null for its own'),
  keep: z.array(sessionId).max(30).describe('Sessions that must not move, such as lunch'),
};
async function waysFor(
  context: AgentContext,
  input: z.output<z.ZodObject<typeof wayInput>>,
): Promise<{ schedule: Schedule; ways: Ways }> {
  const { session, shiftMinutes, start, room, keep } = input;
  if ((shiftMinutes === null) === (start === null)) {
    throw badRequest('Give either shiftMinutes or start.');
  }
  const schedule = await loadSchedule(context);
  const doc = requireSession(schedule, session);
  const startsAt =
    start === null
      ? new Date(+doc.startsAt + (shiftMinutes ?? 0) * 60_000).toISOString()
      : momentOf(schedule, schedule.line(doc).day, start);
  const ways = await findWays(context.org, context.eventId, {
    sessionId: doc._id.toString(),
    startsAt,
    ...(room !== null && { roomId: requireRoom(schedule, room)._id.toString() }),
    keep: keep.map((one) => requireSession(schedule, one)._id.toString()),
  });
  return { schedule, ways };
}
const GOOD_FOR = {
  fewest: 'fewest changes',
  shortest: 'shortest delay',
  same_rooms: 'everybody stays in their room',
};

const findWaysOut = tool({
  name: 'find_ways',
  kind: 'read',
  label: 'Works out what else has to move',
  description:
    'For a session that is late or needs another room, when something else is in the way: works out up to three complete ways in which nothing clashes. Each has a number for propose_way.',
  allow: 'event:edit',
  input: z.strictObject(wayInput),
  async run(context, input) {
    const { schedule, ways } = await waysFor(context, input);
    const clock = (iso: string) => toLocal(iso, schedule.event.timezone).slice(11);
    const roomOf = (id: string | null) =>
      schedule.rooms.find(({ _id }) => _id.toString() === id)?.name ?? 'no room';
    if (ways.options.length === 0) return { result: { ways: [], unless: ways.unless } };
    return {
      result: {
        ways: ways.options.map((way, at) => ({
          number: at + 1,
          goodFor: way.aims.map((aim) => GOOD_FOR[aim]),
          moves: way.changes.map(
            ({ title, before, after }) =>
              `${title}: from ${clock(before.startsAt)}, ${roomOf(before.roomId)} to ${clock(after.startsAt)}-${clock(after.endsAt)}, ${roomOf(after.roomId)}`,
          ),
          peopleWhoChoseThem: way.affected,
          dayEndsAt: way.dayEndsAt && clock(way.dayEndsAt),
        })),
      },
    };
  },
});

const proposeWay = tool({
  name: 'propose_way',
  kind: 'propose',
  label: 'Prepares this way for approval',
  description:
    'Prepares one of the ways from find_ways, with the same input and its number. A person has to approve it.',
  allow: 'event:edit',
  input: z.strictObject({ ...wayInput, number: z.number().int().min(1).max(3), reason }),
  async run(context, { number, reason: why, ...input }) {
    const { schedule, ways } = await waysFor(context, input);
    const way = ways.options[number - 1];
    if (!way) throw badRequest(ways.unless ?? `There are only ${ways.options.length} ways.`);
    const changes = way.changes.map(({ sessionId: id, after }) => ({
      do: 'change',
      sessionId: id,
      set: after,
    }));
    return proposeChanges(context, schedule, changes, why);
  },
});

const proposeNewSession = tool({
  name: 'propose_new_session',
  kind: 'propose',
  label: 'Prepares a new session for approval',
  description: 'Prepares a new session as a draft. A person has to approve it.',
  allow: 'agents:ask',
  input: z.strictObject({
    title: z.string().min(1).max(300),
    day,
    start: time,
    end: time,
    room: z.string().nullable(),
    speakers: z.array(z.string()).max(10).describe('Full names'),
    reason,
  }),
  async run(context, { title, day: onDay, start, end, room, speakers, reason: why }) {
    const schedule = await loadSchedule(context);
    const found = await people.findByNameOrEmail(context.org.id, speakers);
    const list = speakers.map((name) => {
      const fits = found.filter(
        (person) => person.name.toLowerCase() === name.trim().toLowerCase(),
      );
      const [person] = fits;
      if (!person) throw notFound(`There is no person called ${name}.`);
      if (fits.length > 1) throw badRequest(`${fits.length} people are called ${name}. Ask which.`);
      return { personId: person._id.toString(), part: 'speaker' };
    });
    const session = {
      title,
      startsAt: momentOf(schedule, onDay, start),
      endsAt: momentOf(schedule, onDay, end),
      roomId: room ? requireRoom(schedule, room)._id.toString() : null,
      people: list,
    };
    return proposeChanges(context, schedule, [{ do: 'add', session }], why);
  },
});

function peopleIn(sessions: SessionDoc[]): string[] {
  const ids = sessions.flatMap((doc) => doc.people.map(({ personId }) => personId.toString()));
  if (ids.length === 0) throw badRequest('There are no people in these sessions.');
  return [...new Set(ids)];
}

/** Refuses a text with a time or a room that is neither in the schedule nor in a change that waits. */
async function requireRightFacts(
  context: AgentContext,
  schedule: Schedule,
  text: string,
): Promise<void> {
  const query = { status: 'pending', eventId: context.eventId, limit: 50 } as const;
  const { data: waiting } = await listProposals(context.org, query);
  const planned = waiting.flatMap(({ preview }) =>
    preview.kind === 'schedule.apply_changes'
      ? preview.changes.flatMap(({ after }) => after ?? [])
      : [],
  );
  const wrong = wrongFacts(text, schedule, planned);
  if (wrong.length > 0) throw badRequest(`Correct the text. ${wrong.join(' ')}`);
}

const proposeMessage = tool({
  name: 'propose_message',
  kind: 'propose',
  label: 'Prepares a message for approval',
  description:
    'Prepares an email to the people in sessions: speakers, hosts, judges and mentors. Code finds them and their addresses, you never see those. A person has to approve it before it is sent. When a change waits for approval, use the new times from it. {{name}}, {{event}} and {{link}} (the public page) are filled in for each person.',
  allow: 'agents:ask',
  input: z.strictObject({
    subject: z.string().min(1).max(200),
    text: z.string().min(1).max(5000).describe('Plain text. Begin with a greeting to {{name}}'),
    sessions: z
      .array(sessionId)
      .max(50)
      .nullable()
      .describe(
        'The people in these sessions. null only when really everybody in the schedule is meant',
      ),
    reason,
  }),
  async run(context, { subject, text, sessions, reason: why }) {
    const schedule = await loadSchedule(context);
    const chosen =
      sessions === null
        ? schedule.sessions.filter(({ status }) => status === 'published')
        : sessions.map((id) => requireSession(schedule, id));
    const personIds = peopleIn(chosen);
    await requireRightFacts(context, schedule, `${subject}\n${text}`);

    const action = { kind: 'message.send_campaign' as const, subject, text, personIds };
    const proposal = await propose(
      context.org,
      { eventId: context.eventId, action, reason: why },
      `agent:${context.agent}`,
    );
    const { preview } = proposal;
    if (preview.kind !== 'message.send_campaign') throw new Error('A preview of another kind');
    const { recipients, withoutAddress, unsubscribed } = preview;
    return {
      proposalId: proposal.id,
      result: {
        status: 'waiting for approval, nothing was sent',
        recipients,
        withoutAddress: withoutAddress.length,
        unsubscribed,
      },
    };
  },
});

const proposeCalls = tool({
  name: 'propose_calls',
  kind: 'propose',
  label: 'Prepares phone calls for approval',
  description:
    'Prepares phone calls to the people in sessions: speakers, hosts, judges and mentors. An AI voice calls each one, says what you write, asks the question and writes down the answer. Code finds the people and their numbers, you never see those. A person has to approve it first. Use this when somebody has to be reached at once or has to answer, and propose_message for everything else. When a change waits for approval, use the new times from it.',
  allow: 'agents:ask',
  input: z.strictObject({
    say: z
      .string()
      .min(1)
      .max(600)
      .describe(
        'What they have to know, in one or two spoken sentences. The greeting with their name, the organisation and the event comes before it by itself',
      ),
    question: z
      .string()
      .max(200)
      .nullable()
      .describe(
        'One question that they answer, best with yes or no. null when they only have to know',
      ),
    sessions: z.array(sessionId).min(1).max(50).describe('The people in these sessions'),
    language: z
      .enum(['en', 'hi', 'multi'])
      .describe('What these people speak, and what you write in. multi: English or Hindi or both'),
    reason,
  }),
  async run(context, { say, question, sessions, language, reason: why }) {
    const schedule = await loadSchedule(context);
    const personIds = peopleIn(sessions.map((id) => requireSession(schedule, id)));
    await requireRightFacts(context, schedule, `${say}\n${question ?? ''}`);
    const kind = 'phone.start_calls' as const;
    const action = { kind, say, question: question ?? '', language, personIds };
    const proposal = await propose(
      context.org,
      { eventId: context.eventId, action, reason: why },
      `agent:${context.agent}`,
    );
    const { preview } = proposal;
    if (preview.kind !== kind) throw new Error('A preview of another kind');
    return {
      proposalId: proposal.id,
      result: {
        status: 'waiting for approval, nobody was called',
        people: preview.people.length,
        withoutNumber: preview.withoutNumber.length,
        doNotWantCalls: preview.refused,
      },
    };
  },
});

const readBudgetNow = tool({
  name: 'read_budget',
  kind: 'read',
  label: 'Looks at the budget',
  description:
    'The budget of this event, with every sum already made: what was planned, asked for, approved and paid, and what is left, for each part and for everything, and the money from tickets and sponsors.',
  allow: 'money:view',
  input: z.strictObject({}),
  async run({ org, eventId, figures }) {
    const { lines, total, income, resultPaise } = await readBudget(org, eventId);
    // As text, so that nobody has to turn paise into rupees
    const say = (paise: number) => {
      figures?.paise.add(Math.abs(paise));
      return formatPaise(paise);
    };
    const part = (name: string, line: typeof total) => ({
      part: name,
      planned: say(line.plannedPaise),
      askedFor: say(line.requestedPaise),
      approvedNotPaid: say(line.approvedPaise),
      paid: say(line.paidPaise),
      left: say(line.leftPaise),
    });
    const parts = lines.map(({ name, ...line }) => part(name, line));
    const all = part('Everything', total);
    figures?.lines.splice(
      0,
      Infinity,
      ...[...parts, all].map(
        (one) => `${one.part}: planned ${one.planned}, paid ${one.paid}, approved ${one.approvedNotPaid}, left ${one.left}`, // prettier-ignore
      ),
    );
    return {
      result: {
        parts,
        everything: all,
        income: {
          tickets: say(income.ticketsPaise),
          sponsorsWhoPaid: say(income.sponsorsPaidPaise),
          sponsorsWhoAgreed: say(income.sponsorsOpenPaise),
        },
        whatRemainsInTheEnd: say(resultPaise),
      },
    };
  },
});

export const ORGANIZER_TOOLS: readonly Tool[] = [
  findSessions,
  freeRooms,
  findClashes,
  findProblemsNow,
  readBudgetNow,
  findWaysOut,
  proposeScheduleChanges,
  proposeWay,
  proposeNewSession,
  proposeMessage,
  proposeCalls,
];
