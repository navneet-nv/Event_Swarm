import { createHash, randomBytes, randomInt } from 'node:crypto';
import {
  JUDGES_PER_PROJECT,
  MAX_JUDGES,
  type Assignment,
  type Contest,
  type ContestSettings,
  type CreatedJudge,
  type Judge,
  type Judging,
  type MyTeam,
  type PublicResults,
  type Results,
  type SaveProject,
  type SaveScore,
  type Team,
} from '@elswarm/shared';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, notFound, unauthorized } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { actorNames } from '../audit/actors.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import type { RegistrationDoc } from '../tickets/ticket.models.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import { assign } from './assign.ts';
import {
  ContestModel,
  JudgeModel,
  ScoreModel,
  TeamModel,
  type ContestDoc,
  type JudgeDoc,
  type ScoreDoc,
  type TeamDoc,
} from './contest.models.ts';
import { rank } from './results.ts';

type Scope = { organizationId: string; eventId: string };
const DEFAULT = {
  isOn: false,
  maxTeamSize: 4,
  submissionsUntil: null,
  criteria: [],
  confirmedBy: [],
  publishedAt: null,
};
type Settings = Pick<
  ContestDoc,
  'isOn' | 'maxTeamSize' | 'submissionsUntil' | 'criteria' | 'confirmedBy' | 'publishedAt'
>;
const scopeOf = (org: OrgContext, eventId: string): Scope => ({ organizationId: org.id, eventId });
const isLocked = ({ confirmedBy }: Settings) => confirmedBy.length >= 2;
const lockedError = () => conflict('results-locked', 'The results are locked. Nothing can change.');

async function requireEvent({ organizationId, eventId }: Scope, session?: ClientSession) {
  const event = await events.findEvent(organizationId, eventId, session);
  if (!event) throw notFound();
  return event;
}
async function readSettings(scope: Scope, session: ClientSession | null = null): Promise<Settings> {
  return (
    (await ContestModel.findOne({ ...scope })
      .session(session)
      .lean<ContestDoc>()) ?? DEFAULT
  );
}
/** Changes to the contest and to scores wait for each other, so nothing can slip in behind a lock. */
async function lockContest(scope: Scope, session: ClientSession): Promise<Settings> {
  const { eventId, organizationId } = scope;
  await ContestModel.updateOne(
    { organizationId, eventId },
    { $set: { touched: new mongoose.Types.ObjectId() } },
    { upsert: true, session },
  );
  return readSettings(scope, session);
}

// For organisers ---------------------------------------------------------------------------------

async function toContest(doc: Settings): Promise<Contest> {
  const ids = doc.confirmedBy.map(String);
  const actors = await actorNames(ids);
  return {
    isOn: doc.isOn,
    maxTeamSize: doc.maxTeamSize,
    submissionsUntil: doc.submissionsUntil?.toISOString() ?? null,
    criteria: doc.criteria,
    confirmedBy: ids.map((id) => actors(id).name),
    isLocked: isLocked(doc),
    isPublished: doc.publishedAt !== null,
  };
}
export async function readContest(org: OrgContext, eventId: string): Promise<Contest> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  return toContest(await readSettings(scope));
}

/** Criteria cannot change once somebody has scored with them: old and new scores could not be compared. */
export async function saveContest(
  org: OrgContext,
  eventId: string,
  { submissionsUntil, ...input }: ContestSettings,
): Promise<Contest> {
  const scope = scopeOf(org, eventId);
  const saved = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    const before = await lockContest(scope, session);
    const isSame = JSON.stringify(before.criteria) === JSON.stringify(input.criteria);
    if (!isSame && isLocked(before)) throw lockedError();
    if (!isSame && (await ScoreModel.exists({ ...scope }).session(session))) {
      throw conflict('has-scores', 'Judges have scored with these criteria, so they stay.');
    }
    const until = submissionsUntil ? new Date(submissionsUntil) : null;
    await ContestModel.updateOne(
      { ...scope },
      { $set: { ...input, submissionsUntil: until } },
      { session },
    );
    await audit.record(org, 'contest.saved', eventId, session, { isOn: input.isOn });
    return readSettings(scope, session);
  });
  return toContest(saved);
}

async function namesOf(scope: Scope, teams: TeamDoc[]): Promise<Map<string, string>> {
  const ids = teams.flatMap(({ members }) => members.map(String));
  const found = await tickets.findManyById(scope.organizationId, ids);
  return new Map(found.map(({ _id, name }) => [_id.toString(), name]));
}
const toTeam = (doc: TeamDoc, names: Map<string, string>): Team => ({
  id: doc._id.toString(),
  name: doc.name,
  members: doc.members.map((id) => names.get(id.toString()) ?? 'Somebody'),
  project: doc.project,
  submittedAt: doc.submittedAt?.toISOString() ?? null,
});
const allTeams = (scope: Scope, session: ClientSession | null = null) =>
  TeamModel.find({ ...scope })
    .sort({ name: 1, _id: 1 })
    .session(session)
    .lean<TeamDoc[]>();
const handedIn = (teams: TeamDoc[]) => teams.filter(({ project }) => project !== null);

export async function listTeams(org: OrgContext, eventId: string): Promise<Team[]> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const teams = await allTeams(scope);
  const names = await namesOf(scope, teams);
  return teams.map((team) => toTeam(team, names));
}

// Judges -----------------------------------------------------------------------------------------

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const KEY = /^elj_([0-9a-f]{24})_[\w-]{43}$/;
const allJudges = (scope: Scope, session: ClientSession | null = null) =>
  JudgeModel.find({ ...scope })
    .sort({ _id: 1 })
    .session(session)
    .lean<JudgeDoc[]>();

export async function listJudges(org: OrgContext, eventId: string): Promise<Judge[]> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const [judges, scores] = await Promise.all([
    allJudges(scope),
    ScoreModel.find({ ...scope }).lean<ScoreDoc[]>(),
  ]);
  return judges.map(({ _id, name, conflicts, assigned }) => ({
    id: _id.toString(),
    name,
    conflicts: conflicts.map(String),
    assigned: assigned.length,
    scored: scores.filter(({ judgeId }) => judgeId.equals(_id)).length,
  }));
}

/** A judge gets a link and no account. The key is shown once. */
export async function addJudge(
  org: OrgContext,
  eventId: string,
  name: string,
): Promise<CreatedJudge> {
  const scope = scopeOf(org, eventId);
  const key = `elj_${org.id}_${randomBytes(32).toString('base64url')}`;
  const created = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    if ((await allJudges(scope, session)).length >= MAX_JUDGES) {
      throw conflict('too-many-judges', `There can be ${MAX_JUDGES} judges.`);
    }
    const [doc] = await JudgeModel.create([{ ...scope, name, keyHash: hash(key) }], { session });
    if (!doc) throw new Error('MongoDB returned no judge');
    await audit.record(org, 'judge.added', doc._id, session, { name });
    return doc;
  });
  return { id: created._id.toString(), name, conflicts: [], assigned: 0, scored: 0, key };
}

/** With their scores. So not after the results are locked. */
export async function removeJudge(org: OrgContext, eventId: string, judgeId: string) {
  const scope = scopeOf(org, eventId);
  await inTransaction(async (session) => {
    await requireEvent(scope, session);
    if (isLocked(await lockContest(scope, session))) throw lockedError();
    const { deletedCount } = await JudgeModel.deleteOne({ ...scope, _id: judgeId }, { session });
    if (deletedCount === 0) throw notFound();
    await ScoreModel.deleteMany({ ...scope, judgeId }, { session });
    await audit.record(org, 'judge.removed', judgeId, session);
  });
}

export async function setConflicts(
  org: OrgContext,
  eventId: string,
  judgeId: string,
  teamIds: string[],
): Promise<void> {
  const scope = scopeOf(org, eventId);
  await inTransaction(async (session) => {
    const known = new Set((await allTeams(scope, session)).map(({ _id }) => _id.toString()));
    if (teamIds.some((id) => !known.has(id))) throw notFound('One of these teams is not here.');
    const conflicts = teamIds.map((id) => new mongoose.Types.ObjectId(id));
    const { matchedCount } = await JudgeModel.updateOne(
      { ...scope, _id: judgeId },
      { $set: { conflicts } },
      { session },
    );
    if (matchedCount === 0) throw notFound();
    await audit.record(org, 'judge.conflicts', judgeId, session, { teams: teamIds.length });
  });
}

/** Shares the projects out. Who has scored already keeps what they have scored. */
export async function assignJudges(org: OrgContext, eventId: string): Promise<Assignment> {
  const scope = scopeOf(org, eventId);
  return inTransaction(async (session) => {
    await requireEvent(scope, session);
    if (isLocked(await lockContest(scope, session))) throw lockedError();
    if (await ScoreModel.exists({ ...scope }).session(session)) {
      throw conflict('has-scores', 'Judging has begun. Sharing out again would lose scores.');
    }
    const [teams, judges] = [
      handedIn(await allTeams(scope, session)),
      await allJudges(scope, session),
    ];
    if (teams.length === 0) throw badRequest('No team has handed in a project yet.');
    if (judges.length === 0) throw badRequest('There are no judges yet.');
    const conflicts = new Map(
      judges.map((one) => [one._id.toString(), new Set(one.conflicts.map(String))]),
    );
    const found = assign(
      teams.map(({ _id }) => _id.toString()),
      judges.map(({ _id }) => _id.toString()),
      (judge, team) => conflicts.get(judge)?.has(team) ?? false,
      Math.min(JUDGES_PER_PROJECT, judges.length),
    );
    for (const [judgeId, list] of found) {
      const assigned = list.map((id) => new mongoose.Types.ObjectId(id));
      await JudgeModel.updateOne({ ...scope, _id: judgeId }, { $set: { assigned } }, { session });
    }
    const loads = [...found.values()].map(({ length }) => length);
    const seenBy = (id: string) => [...found.values()].filter((list) => list.includes(id)).length;
    const wanted = Math.min(JUDGES_PER_PROJECT, judges.length);
    await audit.record(org, 'judges.assigned', eventId, session, { projects: teams.length });
    return {
      projects: teams.length,
      judges: judges.length,
      most: Math.max(...loads),
      fewest: Math.min(...loads),
      short: teams.filter(({ _id }) => seenBy(_id.toString()) < wanted).map(({ name }) => name),
    };
  });
}

// Judging, without an account --------------------------------------------------------------------

export async function requireJudge(key: string | undefined): Promise<JudgeDoc> {
  const [, organizationId] = KEY.exec(key ?? '') ?? [];
  const keyHash = hash(key ?? '');
  const judge =
    organizationId && (await JudgeModel.findOne({ organizationId, keyHash }).lean<JudgeDoc>());
  if (!judge)
    throw unauthorized('This link is not valid any more. Ask the organisers for a new one.');
  return judge;
}
const scopeOfDoc = ({ organizationId, eventId }: { organizationId: Types.ObjectId; eventId: Types.ObjectId }) => ({ organizationId: organizationId.toString(), eventId: eventId.toString() }); // prettier-ignore

export async function readJudging(judge: JudgeDoc): Promise<Judging> {
  const scope = scopeOfDoc(judge);
  const [event, settings, teams, scores] = await Promise.all([
    requireEvent(scope),
    readSettings(scope),
    allTeams(scope),
    ScoreModel.find({ ...scope, judgeId: judge._id }).lean<ScoreDoc[]>(),
  ]);
  const mine = new Set(judge.assigned.map(String));
  return {
    judge: judge.name,
    event: event.name,
    isLocked: isLocked(settings),
    criteria: settings.criteria,
    projects: teams.flatMap(({ _id, name, project }) => {
      if (!project || !mine.has(_id.toString())) return [];
      const score = scores.find(({ teamId }) => teamId.equals(_id));
      return [
        {
          teamId: _id.toString(),
          team: name,
          project,
          score: score ? { scores: score.scores, note: score.note } : null,
        },
      ];
    }),
  };
}

export async function saveScore(
  judge: JudgeDoc,
  teamId: string,
  { scores, note }: SaveScore,
): Promise<void> {
  const scope = scopeOfDoc(judge);
  if (!judge.assigned.some((id) => id.toString() === teamId)) {
    throw notFound('This project was not given to you.');
  }
  const wasRefused = await inTransaction(async (session) => {
    const settings = await lockContest(scope, session);
    const wanted = settings.criteria.map(({ id }) => id);
    if (wanted.length === 0) throw badRequest('There are no criteria yet.');
    if (wanted.some((id) => scores[id] === undefined)) throw badRequest('Score each criterion.');
    const details = { judge: judge._id.toString() };
    const entry = {
      organizationId: scope.organizationId,
      actor: 'system',
      subjectId: teamId,
      details,
    };
    if (isLocked(settings)) {
      // Somebody tried. That is worth knowing when a result is questioned later.
      await audit.append({ ...entry, action: 'score.refused' }, session);
      return true;
    }
    const clean = Object.fromEntries(wanted.map((id) => [id, scores[id] ?? 0]));
    await ScoreModel.updateOne(
      { ...scope, judgeId: judge._id, teamId },
      { $set: { scores: clean, note, at: new Date() } },
      { upsert: true, session },
    );
    return false;
  });
  if (wasRefused) throw lockedError();
}

// Results ----------------------------------------------------------------------------------------

async function work(scope: Scope, session: ClientSession | null = null) {
  const [settings, teams, scores] = [
    await readSettings(scope, session),
    await allTeams(scope, session),
    await ScoreModel.find({ ...scope })
      .session(session)
      .lean<ScoreDoc[]>(),
  ];
  const { points, isAdjusted } = rank(
    settings.criteria,
    scores.map(({ judgeId, teamId, scores: one }) => ({
      judgeId: judgeId.toString(),
      teamId: teamId.toString(),
      scores: one,
    })),
  );
  const byId = new Map(teams.map((team) => [team._id.toString(), team]));
  const results = points.flatMap((one) => {
    const team = byId.get(one.teamId);
    return team?.project ? [{ ...one, team: team.name, title: team.project.title }] : [];
  });
  const scored = new Set(points.map(({ teamId }) => teamId));
  const unscored = handedIn(teams).filter(({ _id }) => !scored.has(_id.toString()));
  return { settings, results, scores, isAdjusted, unscored: unscored.map(({ name }) => name) };
}
export async function readResults(org: OrgContext, eventId: string): Promise<Results> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const { results, unscored, isAdjusted } = await work(scope);
  return { results, unscored, isAdjusted };
}

/** The second person who says that the results are right locks them. Nobody can be both. */
export async function confirmResults(org: OrgContext, eventId: string): Promise<Contest> {
  const scope = scopeOf(org, eventId);
  const saved = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    const settings = await lockContest(scope, session);
    if (isLocked(settings)) return settings;
    if (settings.confirmedBy.some((id) => id.toString() === org.userId)) {
      throw conflict('needs-another', 'You have confirmed already. Somebody else has to as well.');
    }
    const { results, unscored } = await work(scope, session);
    if (results.length === 0) throw badRequest('There are no results yet.');
    if (unscored.length > 0) throw badRequest(`Not scored yet: ${unscored.join(', ')}.`);
    await ContestModel.updateOne(
      { ...scope },
      { $push: { confirmedBy: new mongoose.Types.ObjectId(org.userId) } },
      { session },
    );
    await audit.record(org, 'results.confirmed', eventId, session, { projects: results.length });
    return readSettings(scope, session);
  });
  return toContest(saved);
}
/** As long as only one has confirmed, it can be taken back. */
export async function unconfirmResults(org: OrgContext, eventId: string): Promise<Contest> {
  const scope = scopeOf(org, eventId);
  const saved = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    if (isLocked(await lockContest(scope, session))) throw lockedError();
    await ContestModel.updateOne({ ...scope }, { $set: { confirmedBy: [] } }, { session });
    await audit.record(org, 'results.unconfirmed', eventId, session);
    return readSettings(scope, session);
  });
  return toContest(saved);
}
export async function publishResults(org: OrgContext, eventId: string): Promise<Contest> {
  const scope = scopeOf(org, eventId);
  const saved = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    if (!isLocked(await lockContest(scope, session))) {
      throw conflict('not-locked', 'Two people have to confirm the results first.');
    }
    await ContestModel.updateOne(
      { ...scope, publishedAt: null },
      { $set: { publishedAt: new Date() } },
      { session },
    );
    await audit.record(org, 'results.published', eventId, session);
    return readSettings(scope, session);
  });
  return toContest(saved);
}
export async function readPublicResults(scope: Scope): Promise<PublicResults> {
  const { settings, results } = await work(scope);
  if (!settings.publishedAt) return { results: [] };
  return {
    results: results.map(({ place, team, title, adjusted }) => ({
      place,
      team,
      title,
      points: adjusted,
    })),
  };
}

// For somebody with a ticket ---------------------------------------------------------------------

async function requireTicket(code: string, session?: ClientSession): Promise<RegistrationDoc> {
  const doc = await tickets.findByCode(code, session);
  if (doc?.status !== 'confirmed') throw notFound('There is no such ticket.');
  return doc;
}
const teamOf = ({ _id, organizationId }: RegistrationDoc, session: ClientSession | null = null) =>
  TeamModel.findOne({ organizationId, members: _id }).session(session).lean<TeamDoc>();
const isOpen = ({ isOn, submissionsUntil }: Settings, now = new Date()) =>
  isOn && (submissionsUntil === null || now < submissionsUntil);

export async function readMyTeam(code: string): Promise<MyTeam> {
  const ticket = await requireTicket(code);
  const scope = scopeOfDoc(ticket);
  const [settings, team] = await Promise.all([readSettings(scope), teamOf(ticket)]);
  const names = team ? await namesOf(scope, [team]) : new Map<string, string>();
  let result: MyTeam['result'] = null;
  if (team && settings.publishedAt) {
    const { results, scores } = await work(scope);
    const mine = results.find(({ teamId }) => teamId === team._id.toString());
    const notes = scores.filter(({ teamId, note }) => teamId.equals(team._id) && note);
    if (mine) {
      const { place, adjusted } = mine;
      result = {
        place,
        of: results.length,
        points: adjusted,
        notes: notes.map(({ note }) => note),
      };
    }
  }
  return {
    isOn: settings.isOn,
    maxTeamSize: settings.maxTeamSize,
    submissionsUntil: settings.submissionsUntil?.toISOString() ?? null,
    canSubmit: isOpen(settings),
    team: team && {
      ...toTeam(team, names),
      // The team sees what it works on, and not only what it handed in
      project: team.draft ?? team.project,
      joinCode: team.joinCode,
    },
    result,
  };
}

// Without letters that look like others, because people read it aloud
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeJoinCode = () =>
  Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

export async function createTeam(code: string, name: string): Promise<MyTeam> {
  try {
    await inTransaction(async (session) => {
      const ticket = await requireTicket(code, session);
      const scope = scopeOfDoc(ticket);
      if (!(await readSettings(scope, session)).isOn)
        throw conflict('no-teams', 'There are no teams here.');
      if (await teamOf(ticket, session)) throw conflict('has-team', 'You are in a team already.');
      const values = { ...scope, name, joinCode: makeJoinCode(), members: [ticket._id] };
      await TeamModel.create([values], { session });
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('team-exists', `There is already a team called “${name}”.`);
  }
  return readMyTeam(code);
}

export async function joinTeam(code: string, joinCode: string): Promise<MyTeam> {
  await inTransaction(async (session) => {
    const ticket = await requireTicket(code, session);
    const scope = scopeOfDoc(ticket);
    const { isOn, maxTeamSize } = await readSettings(scope, session);
    if (!isOn) throw conflict('no-teams', 'There are no teams here.');
    if (await teamOf(ticket, session)) throw conflict('has-team', 'You are in a team already.');
    // Comparing the size and adding somebody is one step, so the last place is taken once
    const room = { $lt: [{ $size: '$members' }, maxTeamSize] };
    const joined = await TeamModel.findOneAndUpdate(
      { ...scope, joinCode, $expr: mongoose.trusted(room) },
      { $push: { members: ticket._id } },
      { session },
    );
    if (joined) return;
    if (await TeamModel.exists({ ...scope, joinCode }).session(session)) {
      throw conflict('team-full', `This team is full. A team has ${maxTeamSize} people at most.`);
    }
    throw notFound('There is no team with this code.');
  });
  return readMyTeam(code);
}

/** The last one who leaves closes the door: the team is gone, unless it has handed something in. */
export async function leaveTeam(code: string): Promise<MyTeam> {
  await inTransaction(async (session) => {
    const ticket = await requireTicket(code, session);
    const team = await teamOf(ticket, session);
    if (!team) return;
    const key = { organizationId: team.organizationId, _id: team._id };
    if (team.members.length > 1) {
      await TeamModel.updateOne(key, { $pull: { members: ticket._id } }, { session });
      return;
    }
    if (team.project) {
      throw conflict('has-project', 'Your team has handed in a project, so somebody has to stay.');
    }
    await TeamModel.deleteOne(key, { session });
  });
  return readMyTeam(code);
}

/** The clock of the server decides about the deadline, and not the one of a laptop. */
export async function saveProject(
  code: string,
  { isFinal, ...project }: SaveProject,
): Promise<MyTeam> {
  await inTransaction(async (session) => {
    const ticket = await requireTicket(code, session);
    const team = await teamOf(ticket, session);
    if (!team) throw conflict('no-team', 'Make a team first. One person is enough.');
    const settings = await readSettings(scopeOfDoc(ticket), session);
    if (!isOpen(settings)) throw conflict('too-late', 'Projects cannot be handed in any more.');
    const changes = isFinal
      ? { draft: null, project, submittedAt: new Date() }
      : { draft: project };
    await TeamModel.updateOne(
      { organizationId: team.organizationId, _id: team._id },
      { $set: changes },
      { session },
    );
  });
  return readMyTeam(code);
}

/** For a draft event that is deleted. */
export async function removeAll(scope: Scope, session: ClientSession): Promise<void> {
  await ContestModel.deleteMany({ ...scope }, { session });
  await TeamModel.deleteMany({ ...scope }, { session });
  await JudgeModel.deleteMany({ ...scope }, { session });
  await ScoreModel.deleteMany({ ...scope }, { session });
}
