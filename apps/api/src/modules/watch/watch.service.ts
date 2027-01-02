import type { CreateIssue, Issue, Live, LiveSession, Problem } from '@elswarm/shared';
import mongoose from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as proposals from '../approvals/proposal.repo.ts';
import { actorNames } from '../audit/actors.ts';
import * as audit from '../audit/audit.repo.ts';
import * as calls from '../calls/call.repo.ts';
import * as doors from '../doors/door.repo.ts';
import * as events from '../events/event.repo.ts';
import * as helpline from '../helpline/helpline.repo.ts';
import * as campaigns from '../messages/campaign.repo.ts';
import * as people from '../people/person.repo.ts';
import * as sessions from '../schedule/session.repo.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import { findProblems, type Situation } from './rules.ts';
import { IssueModel, SeenProblemModel, type IssueDoc, type SeenDoc } from './watch.models.ts';

const HOUR_MS = 60 * 60 * 1000;
/** Calls and messages from before this were about another day. */
const LOOK_BACK_MS = 24 * HOUR_MS;
const NEXT_MS = 2 * HOUR_MS;
const A_FEW = { limit: 50 };

const scopeOf = (org: OrgContext, eventId: string) => ({ organizationId: org.id, eventId });

/** Reads everything at once that the rules look at. */
async function readSituation(org: OrgContext, eventId: string, now: Date) {
  const scope = scopeOf(org, eventId);
  const event = await events.findEvent(org.id, eventId);
  if (!event) throw notFound();
  const since = new Date(+now - LOOK_BACK_MS);
  const [rooms, all, waiting, lists, sent, phones, letIn, issues, questions] = await Promise.all([
    events.listRooms(org.id, eventId),
    sessions.listAll(scope),
    proposals.list(org.id, { status: 'pending', eventId }, A_FEW),
    calls.listLists(org.id, eventId, A_FEW),
    campaigns.listCampaigns(org.id, eventId, A_FEW),
    doors.list(scope),
    doors.countLetIn(scope),
    IssueModel.find({ ...scope, doneAt: null }).lean<IssueDoc[]>(),
    helpline.countQuestions(scope),
  ]);
  const close = all.filter(
    ({ startsAt, endsAt }) => endsAt > since && +startsAt < +now + LOOK_BACK_MS,
  );
  const ids = [...new Set(close.flatMap((doc) => doc.people.map((p) => p.personId.toString())))];
  const [persons, here] = await Promise.all([
    people.findMany(org.id, ids),
    tickets.whoIsHere(scope, ids),
  ]);
  const names = new Map(persons.map(({ _id, name }) => [_id.toString(), name]));
  const roomNames = new Map(rooms.map(({ _id, name }) => [_id.toString(), name]));
  const talked = (
    await Promise.all(
      lists
        .filter(({ createdAt }) => createdAt > since)
        .map(({ _id }) => calls.listCalls({ organizationId: org.id, listId: _id.toString() })),
    )
  ).flat();
  const undelivered = await Promise.all(
    sent
      .filter(({ createdAt }) => createdAt > since)
      .map(async ({ _id, subject }) => {
        const { failed, unknown } = await campaigns.count({ organizationId: org.id, campaignId: _id.toString() }); // prettier-ignore
        return { id: _id.toString(), subject, count: failed + unknown };
      }),
  );
  const situation: Situation = {
    now,
    timezone: event.timezone,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    sessions: close.map((doc) => ({
      id: doc._id.toString(),
      title: doc.title,
      status: doc.status,
      startsAt: doc.startsAt,
      endsAt: doc.endsAt,
      room: roomNames.get(doc.roomId?.toString() ?? '') ?? null,
      people: doc.people.map(({ personId }) => ({
        name: names.get(personId.toString()) ?? 'Somebody',
        isHere: here.get(personId.toString()) ?? null,
      })),
    })),
    waiting: waiting.map(({ _id, createdAt }) => ({ id: _id.toString(), since: createdAt })),
    calls: talked
      .filter(({ status }) => status === 'done' || status === 'no_answer' || status === 'failed')
      .map(({ _id, name, result, note, status }) => ({
        id: _id.toString(),
        name,
        result,
        note,
        wasReached: status === 'done' && result !== 'voicemail' && result !== 'wrong_person',
      })),
    undelivered: undelivered.filter(({ count }) => count > 0),
    doors: phones.map(({ _id, name, lastSeenAt }) => {
      const id = _id.toString();
      return { id, name, lastSeenAt, letIn: letIn.get(id) ?? 0 };
    }),
    issues: issues.map(({ _id, title, place, isUrgent, createdAt }) => ({
      id: _id.toString(),
      title,
      place,
      isUrgent,
      since: createdAt,
    })),
    openQuestions: questions,
  };
  return situation;
}

/** What is on, what comes next, and what needs somebody. */
export async function readLive(org: OrgContext, eventId: string, now = new Date()): Promise<Live> {
  const situation = await readSituation(org, eventId, now);
  const found = findProblems(situation);
  const key = mongoose.trusted({ $in: found.map((one) => one.key) });
  const seen = await SeenProblemModel.find({ ...scopeOf(org, eventId), key }).lean<SeenDoc[]>();
  const actors = await actorNames(seen.map(({ by }) => by.toString()));
  const seenBy = new Map(seen.map((one) => [one.key, actors(one.by.toString()).name]));
  const isPublished = ({ status }: Situation['sessions'][number]) => status === 'published';
  const shown = situation.sessions
    .filter(isPublished)
    .toSorted((a, b) => +a.startsAt - +b.startsAt);
  const toLive = (one: Situation['sessions'][number]): LiveSession => ({
    id: one.id,
    title: one.title,
    startsAt: one.startsAt.toISOString(),
    endsAt: one.endsAt.toISOString(),
    room: one.room,
    people: one.people.map(({ name }) => name),
  });
  return {
    at: now.toISOString(),
    now: shown.filter(({ startsAt, endsAt }) => startsAt <= now && endsAt > now).map(toLive),
    next: shown.filter(({ startsAt }) => startsAt > now && +startsAt <= +now + NEXT_MS).map(toLive),
    problems: found.map((one): Problem => ({ ...one, seenBy: seenBy.get(one.key) ?? null })),
  };
}

/** Somebody looks after it. It stays in the list, so that the others know who. */
export async function noteSeen(org: OrgContext, eventId: string, key: string): Promise<void> {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
  await SeenProblemModel.updateOne(
    { ...scopeOf(org, eventId), key },
    { $setOnInsert: { by: new mongoose.Types.ObjectId(org.userId), at: new Date() } },
    { upsert: true },
  );
}

// Issues -----------------------------------------------------------------------------------------

async function toIssues(docs: IssueDoc[]): Promise<Issue[]> {
  const ids = docs.flatMap(({ by, doneBy }) => [by, ...(doneBy ? [doneBy] : [])].map(String));
  const actors = await actorNames(ids);
  return docs.map(({ _id, title, place, isUrgent, by, doneBy, doneAt, createdAt }) => ({
    id: _id.toString(),
    title,
    place,
    isUrgent,
    by: actors(by.toString()).name,
    at: createdAt.toISOString(),
    doneBy: doneBy && actors(doneBy.toString()).name,
    doneAt: doneAt?.toISOString() ?? null,
  }));
}

export async function listIssues(org: OrgContext, eventId: string): Promise<Issue[]> {
  if (!(await events.findEvent(org.id, eventId))) throw notFound();
  const scope = scopeOf(org, eventId);
  const doneAt = mongoose.trusted({ $gt: new Date(Date.now() - LOOK_BACK_MS) });
  const [open, done] = await Promise.all([
    IssueModel.find({ ...scope, doneAt: null })
      .sort({ isUrgent: -1, createdAt: 1 })
      .limit(200)
      .lean<IssueDoc[]>(),
    IssueModel.find({ ...scope, doneAt })
      .sort({ doneAt: -1 })
      .limit(20)
      .lean<IssueDoc[]>(),
  ]);
  return toIssues([...open, ...done]);
}

export async function createIssue(
  org: OrgContext,
  eventId: string,
  input: CreateIssue,
): Promise<Issue> {
  const doc = await inTransaction(async (session) => {
    if (!(await events.findEvent(org.id, eventId, session))) throw notFound();
    const values = { ...scopeOf(org, eventId), ...input, by: org.userId };
    const [created] = await IssueModel.create([values], { session });
    if (!created) throw new Error('MongoDB returned no issue');
    await audit.record(org, 'issue.reported', created._id, session, { isUrgent: input.isUrgent });
    return created.toObject();
  });
  const [issue] = await toIssues([doc]);
  return issue as Issue;
}

export async function setIssueDone(
  org: OrgContext,
  issueId: string,
  isDone: boolean,
): Promise<Issue> {
  const doc = await inTransaction(async (session) => {
    const changes = isDone
      ? { doneBy: org.userId, doneAt: new Date() }
      : { doneBy: null, doneAt: null };
    const updated = await IssueModel.findOneAndUpdate(
      { organizationId: org.id, _id: issueId },
      { $set: changes },
      { session, returnDocument: 'after' },
    ).lean<IssueDoc>();
    if (!updated) throw notFound();
    await audit.record(org, isDone ? 'issue.done' : 'issue.reopened', issueId, session);
    return updated;
  });
  const [issue] = await toIssues([doc]);
  return issue as Issue;
}
