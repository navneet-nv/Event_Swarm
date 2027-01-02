import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import {
  CreateSessionSchema,
  IdSchema,
  PageQuerySchema,
  SessionChangesSchema,
  SessionContentSchema,
} from './event.ts';
import { StartCallsPreviewSchema, StartCallsSchema } from './call.ts';
import { RefundTicketPreviewSchema, RefundTicketSchema } from './payment.ts';
import { SendCampaignPreviewSchema, SendCampaignSchema } from './message.ts';

// Nothing that reaches people, money or the schedule on the suggestion of an agent happens directly.
// It is written down here first, a person approves exactly this content, and then a worker does it.
// What each kind may do and who may approve it is in apps/api/src/modules/approvals/registry.ts.

const count = z.number().int().min(0);

const scheduleChange = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('add'), session: CreateSessionSchema }),
  z.strictObject({ do: z.literal('change'), sessionId: IdSchema, set: SessionChangesSchema }),
  z.strictObject({ do: z.literal('delete'), sessionId: IdSchema }),
]);
const ApplyChangesSchema = z.strictObject({
  kind: z.literal('schedule.apply_changes'),
  /** The schedule that the suggestion was made for. On any other one it is not carried out. */
  scheduleVersion: count,
  changes: z
    .array(scheduleChange)
    .min(1, 'Nothing would change')
    .max(100)
    .refine((list) => {
      const ids = list.flatMap((change) => (change.do === 'add' ? [] : [change.sessionId]));
      return new Set(ids).size === ids.length;
    }, 'Each session can be changed once'),
});
export type ApplyChanges = z.infer<typeof ApplyChangesSchema>;

export const ActionSchema = z.discriminatedUnion('kind', [
  ApplyChangesSchema,
  SendCampaignSchema,
  StartCallsSchema,
  RefundTicketSchema,
]);
export type Action = z.infer<typeof ActionSchema>;

/** What a person sees before they decide. It is saved with the proposal and covered by its hash. */
export const PreviewSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('schedule.apply_changes'),
    /** `before` is null for a new session, `after` for one that is deleted. */
    changes: z.array(
      z.strictObject({
        before: SessionContentSchema.nullable(),
        after: SessionContentSchema.nullable(),
      }),
    ),
  }),
  SendCampaignPreviewSchema,
  StartCallsPreviewSchema,
  RefundTicketPreviewSchema,
]);
export type Preview = z.infer<typeof PreviewSchema>;

export const PROPOSAL_STATUSES = [
  'pending',
  'approved',
  'done',
  'failed',
  'stopped',
  'rejected',
  'replaced',
  'expired',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

const hash = z.string().regex(/^[0-9a-f]{64}$/, 'This is not a hash');
const reason = z.string().trim().max(1000).default('');

export const CreateProposalSchema = z.strictObject({
  eventId: IdSchema,
  action: ActionSchema,
  /** Why, in the words of who suggests it. */
  reason,
});
export type CreateProposal = z.infer<typeof CreateProposalSchema>;
export const ReplaceProposalSchema = CreateProposalSchema.omit({ eventId: true });
export type ReplaceProposal = z.infer<typeof ReplaceProposalSchema>;
/** The hash that came with the proposal, so that nobody can approve something they did not see. */
export const ApproveProposalSchema = z.strictObject({ hash });
export const RejectProposalSchema = z.strictObject({ reason });

/** Who did something: a person, an agent, or EL Swarm itself. */
export const ActorSchema = z.strictObject({
  name: z.string(),
  kind: z.enum(['person', 'agent', 'system']),
});
export type Actor = z.infer<typeof ActorSchema>;

export const ProposalSchema = z.strictObject({
  id: z.string(),
  eventId: z.string(),
  action: ActionSchema,
  preview: PreviewSchema,
  reason: z.string(),
  hash,
  status: z.enum(PROPOSAL_STATUSES),
  /** Everything that happened to it, oldest first. The first entry says who suggested it. */
  history: z.array(
    z.strictObject({
      status: z.enum(PROPOSAL_STATUSES),
      at: z.iso.datetime(),
      by: ActorSchema,
    }),
  ),
  /** Why it was rejected, stopped or did not work. */
  problem: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  replaces: z.string().nullable(),
  replacedBy: z.string().nullable(),
});
export type Proposal = z.infer<typeof ProposalSchema>;
export const ProposalPageSchema = PaginatedSchema(ProposalSchema);
export const ProposalQuerySchema = PageQuerySchema.extend({
  status: z.enum(PROPOSAL_STATUSES).optional(),
  eventId: IdSchema.optional(),
});
export type ProposalQuery = z.infer<typeof ProposalQuerySchema>;

// The audit log ------------------------------------------------------------------------------------

export const AuditEntrySchema = z.strictObject({
  id: z.string(),
  at: z.iso.datetime(),
  by: ActorSchema,
  action: z.string(),
  subjectId: z.string(),
  details: z.record(z.string(), z.unknown()),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
export const AuditPageSchema = PaginatedSchema(AuditEntrySchema);
export const AuditQuerySchema = PageQuerySchema.extend({ subjectId: IdSchema.optional() });
export type AuditQuery = z.infer<typeof AuditQuerySchema>;
