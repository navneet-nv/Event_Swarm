import type { Action, Preview, ProposalStatus } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

/**
 * Where a proposal can go from each state. Nothing leaves a state without an entry here, and MongoDB
 * checks the same list itself (lib/collection-rules.ts).
 */
export const TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  pending: ['approved', 'rejected', 'replaced', 'expired'],
  approved: ['done', 'failed', 'stopped', 'expired'],
  done: [],
  failed: [],
  stopped: [],
  rejected: [],
  replaced: [],
  expired: [],
};
/** States that only an approved proposal can reach. */
export const NEEDS_APPROVAL: readonly ProposalStatus[] = ['approved', 'done', 'failed', 'stopped'];

export type ProposalDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  action: Action;
  preview: Preview;
  reason: string;
  /** Of the organisation, the event, the action and the preview. See contentHash. */
  hash: string;
  status: ProposalStatus;
  /** `by` is a user ID, "agent:name" or "system". */
  history: { status: ProposalStatus; at: Date; by: string }[];
  /** A person. An "agent:name" does not fit in here, and MongoDB refuses it as well. */
  approvedBy: Types.ObjectId | null;
  approvedHash: string | null;
  problem: string | null;
  expiresAt: Date;
  replaces: Types.ObjectId | null;
  replacedBy: Types.ObjectId | null;
  createdAt: Date;
};

const reference = { type: Schema.Types.ObjectId, default: null };
const proposalSchema = new Schema<ProposalDoc>(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
    action: { type: Schema.Types.Mixed, required: true, immutable: true },
    preview: { type: Schema.Types.Mixed, required: true, immutable: true },
    reason: { type: String, default: '', immutable: true },
    hash: { type: String, required: true, immutable: true },
    status: { type: String, enum: Object.keys(TRANSITIONS), required: true },
    history: [
      new Schema(
        {
          status: { type: String, required: true },
          at: { type: Date, required: true },
          by: { type: String, required: true },
        },
        { _id: false },
      ),
    ],
    approvedBy: { ...reference, ref: 'User' },
    approvedHash: { type: String, default: null },
    problem: { type: String, default: null },
    expiresAt: { type: Date, required: true, immutable: true },
    replaces: { ...reference, immutable: true },
    replacedBy: reference,
  },
  // Without minimize: false an empty object would vanish, and the hash would not fit any more
  { timestamps: { updatedAt: false }, minimize: false },
);
proposalSchema.plugin(tenantGuard);
proposalSchema.index({ organizationId: 1, createdAt: -1, _id: -1 });
proposalSchema.index({ organizationId: 1, status: 1, createdAt: -1, _id: -1 });

export const ProposalModel = model<ProposalDoc>('Proposal', proposalSchema, 'action_proposals');
