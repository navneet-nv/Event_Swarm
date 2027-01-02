import { z } from 'zod';
import { IdSchema } from './event.ts';
import { TicketCodeSchema } from './ticket.ts';

export const MAX_SCORE = 10;
/** Each project is seen by this many judges, if there are enough without a conflict. */
export const JUDGES_PER_PROJECT = 3;
/** With fewer projects than this nobody can say whether a judge is strict, or had weak projects. */
export const MIN_FOR_ADJUSTING = 5;
export const MAX_JUDGES = 100;

const count = z.number().int().min(0);
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^\P{Cc}*$/u, 'This is one line');

// Setting it up ----------------------------------------------------------------------------------

export const CriterionSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{4,20}$/),
  name: line(80).min(1, 'Give it a name'),
  /** What a high score means. Judges see it beside the field. */
  description: z.string().trim().max(300),
  weight: z.number().int().min(1).max(10),
});
export type Criterion = z.infer<typeof CriterionSchema>;

export const ContestSettingsSchema = z.strictObject({
  /** Visitors with a ticket can make teams and hand in projects. */
  isOn: z.boolean(),
  maxTeamSize: z.number().int().min(1).max(20),
  /** By the clock of the server. null while it is open without an end. */
  submissionsUntil: z.iso.datetime({ offset: true }).nullable(),
  criteria: z
    .array(CriterionSchema)
    .max(10)
    .refine((list) => new Set(list.map(({ id }) => id)).size === list.length, 'Use each ID once'),
});
export type ContestSettings = z.infer<typeof ContestSettingsSchema>;

export const ContestSchema = z.strictObject({
  ...ContestSettingsSchema.shape,
  submissionsUntil: z.iso.datetime().nullable(),
  /** The names of those who have confirmed the results. Two lock them for good. */
  confirmedBy: z.array(z.string()),
  isLocked: z.boolean(),
  /** Visitors can see the results. */
  isPublished: z.boolean(),
});
export type Contest = z.infer<typeof ContestSchema>;

// Teams and projects -----------------------------------------------------------------------------

const url = z
  .url({ protocol: /^https?$/, error: 'Begin with https://' })
  .max(500)
  .nullable();
export const ProjectSchema = z.strictObject({
  title: line(150).min(1, 'Give it a title'),
  summary: z.string().trim().max(3000),
  repository: url,
  demo: url,
});
export type Project = z.infer<typeof ProjectSchema>;
export const SaveProjectSchema = z.strictObject({
  ...ProjectSchema.shape,
  /** A draft is only for the team. Handing in again replaces what was handed in. */
  isFinal: z.boolean(),
});
export type SaveProject = z.infer<typeof SaveProjectSchema>;

export const TeamSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  members: z.array(z.string()),
  project: ProjectSchema.nullable(),
  submittedAt: z.iso.datetime().nullable(),
});
export type Team = z.infer<typeof TeamSchema>;
export const TeamListSchema = z.strictObject({ data: z.array(TeamSchema) });

/** Short, because somebody reads it to the person beside them. */
export const JoinCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6}$/, 'This is not a code of a team');
export const CreateTeamSchema = z.strictObject({ name: line(80).min(1, 'Give your team a name') });
export const JoinTeamSchema = z.strictObject({ code: JoinCodeSchema });

/** What the holder of a ticket sees. */
export const MyTeamSchema = z.strictObject({
  isOn: z.boolean(),
  maxTeamSize: count,
  submissionsUntil: z.iso.datetime().nullable(),
  canSubmit: z.boolean(),
  team: TeamSchema.extend({ joinCode: z.string() }).nullable(),
  /** After the results are public. Notes of judges come without a name. */
  result: z
    .strictObject({ place: count, of: count, points: z.number(), notes: z.array(z.string()) })
    .nullable(),
});
export type MyTeam = z.infer<typeof MyTeamSchema>;
export const TeamTicketSchema = z.strictObject({ code: TicketCodeSchema });

// Judges -----------------------------------------------------------------------------------------

export const CreateJudgeSchema = z.strictObject({ name: line(100).min(1, 'Give a name') });
export const JudgeSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /** Teams that they know too well. They never get these. */
  conflicts: z.array(z.string()),
  assigned: count,
  scored: count,
});
export type Judge = z.infer<typeof JudgeSchema>;
export const JudgeListSchema = z.strictObject({ data: z.array(JudgeSchema) });
export const CreatedJudgeSchema = z.strictObject({ ...JudgeSchema.shape, key: z.string() });
export type CreatedJudge = z.infer<typeof CreatedJudgeSchema>;
export const SetConflictsSchema = z.strictObject({ teamIds: z.array(IdSchema).max(500) });

export const AssignmentSchema = z.strictObject({
  projects: count,
  judges: count,
  /** How many projects the judge with the most and the one with the fewest have. */
  most: count,
  fewest: count,
  /** Projects that fewer judges see than planned, because the others have a conflict. */
  short: z.array(z.string()),
});
export type Assignment = z.infer<typeof AssignmentSchema>;

const scores = z.record(z.string().max(20), z.number().int().min(0).max(MAX_SCORE));
export const SaveScoreSchema = z.strictObject({
  scores,
  /** The team reads it after the results are public. */
  note: z.string().trim().max(1000),
});
export type SaveScore = z.infer<typeof SaveScoreSchema>;
export const JudgingSchema = z.strictObject({
  judge: z.string(),
  event: z.string(),
  isLocked: z.boolean(),
  criteria: z.array(CriterionSchema),
  projects: z.array(
    z.strictObject({
      teamId: z.string(),
      team: z.string(),
      project: ProjectSchema,
      score: SaveScoreSchema.nullable(),
    }),
  ),
});
export type Judging = z.infer<typeof JudgingSchema>;

// Results ----------------------------------------------------------------------------------------

export const ResultSchema = z.strictObject({
  teamId: z.string(),
  team: z.string(),
  title: z.string(),
  /** Out of 100: the average of its judges. */
  raw: z.number(),
  /** The same, with strict and generous judges evened out. */
  adjusted: z.number(),
  scores: count,
  place: count,
});
export type Result = z.infer<typeof ResultSchema>;
export const ResultsSchema = z.strictObject({
  results: z.array(ResultSchema),
  /** Projects that were handed in and that nobody has scored yet. */
  unscored: z.array(z.string()),
  /** False when judges have too few projects to compare them. Then raw points count. */
  isAdjusted: z.boolean(),
});
export type Results = z.infer<typeof ResultsSchema>;
export const PublicResultsSchema = z.strictObject({
  results: z.array(
    z.strictObject({ place: count, team: z.string(), title: z.string(), points: z.number() }),
  ),
});
export type PublicResults = z.infer<typeof PublicResultsSchema>;
