import type { Criterion, Project } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

export type ContestDoc = Tenant & {
  isOn: boolean;
  maxTeamSize: number;
  submissionsUntil: Date | null;
  criteria: Criterion[];
  /** Two different people. Then nothing can be scored any more. */
  confirmedBy: Types.ObjectId[];
  publishedAt: Date | null;
  touched?: Types.ObjectId;
};
const contestSchema = new Schema<ContestDoc>({
  eventId: reference('Event'),
  isOn: { type: Boolean, default: false },
  maxTeamSize: { type: Number, default: 4 },
  submissionsUntil: { type: Date, default: null },
  criteria: { type: [Schema.Types.Mixed], default: [] } as never,
  confirmedBy: { type: [Schema.Types.ObjectId], default: [] },
  publishedAt: { type: Date, default: null },
  // Written before every change, so that changes wait for each other. See lockContest.
  touched: Schema.Types.ObjectId,
});
contestSchema.plugin(tenantGuard);
contestSchema.index({ organizationId: 1, eventId: 1 }, { unique: true });
export const ContestModel = model<ContestDoc>('Contest', contestSchema, 'contests');

export type TeamDoc = Tenant & {
  name: string;
  joinCode: string;
  /** Registrations. Whoever holds the ticket belongs to the team. */
  members: Types.ObjectId[];
  draft: Project | null;
  /** What judges see. It stays as it was handed in while the team works on a new draft. */
  project: Project | null;
  submittedAt: Date | null;
  createdAt: Date;
};
const teamSchema = new Schema<TeamDoc>(
  {
    eventId: reference('Event'),
    name: { type: String, required: true },
    joinCode: { type: String, required: true, immutable: true },
    members: { type: [Schema.Types.ObjectId], required: true },
    draft: { type: Schema.Types.Mixed, default: null },
    project: { type: Schema.Types.Mixed, default: null },
    submittedAt: { type: Date, default: null },
  },
  { timestamps: { updatedAt: false } },
);
teamSchema.plugin(tenantGuard);
teamSchema.index({ organizationId: 1, eventId: 1, joinCode: 1 }, { unique: true });
teamSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
// Nobody is in two teams, whatever the code does. Without the filter, two teams that everybody has left
// would count as having the same member.
teamSchema.index(
  { organizationId: 1, members: 1 },
  { unique: true, partialFilterExpression: { members: { $type: 'objectId' } } },
);
export const TeamModel = model<TeamDoc>('Team', teamSchema, 'teams');

export type JudgeDoc = Tenant & {
  name: string;
  /** SHA-256. The key itself is in the link and never stored. */
  keyHash: string;
  conflicts: Types.ObjectId[];
  /** Teams. */
  assigned: Types.ObjectId[];
};
const judgeSchema = new Schema<JudgeDoc>({
  eventId: reference('Event'),
  name: { type: String, required: true },
  keyHash: { type: String, required: true, immutable: true, unique: true },
  conflicts: { type: [Schema.Types.ObjectId], default: [] },
  assigned: { type: [Schema.Types.ObjectId], default: [] },
});
judgeSchema.plugin(tenantGuard);
judgeSchema.index({ organizationId: 1, eventId: 1, _id: 1 });
export const JudgeModel = model<JudgeDoc>('Judge', judgeSchema, 'judges');

export type ScoreDoc = Tenant & {
  judgeId: Types.ObjectId;
  teamId: Types.ObjectId;
  scores: Record<string, number>;
  note: string;
  at: Date;
};
const scoreSchema = new Schema<ScoreDoc>({
  eventId: reference('Event'),
  judgeId: reference('Judge'),
  teamId: reference('Team'),
  scores: { type: Schema.Types.Mixed, required: true },
  note: { type: String, default: '' },
  at: { type: Date, required: true },
});
scoreSchema.plugin(tenantGuard);
scoreSchema.index({ organizationId: 1, judgeId: 1, teamId: 1 }, { unique: true });
scoreSchema.index({ organizationId: 1, eventId: 1 });
export const ScoreModel = model<ScoreDoc>('Score', scoreSchema, 'scores');
