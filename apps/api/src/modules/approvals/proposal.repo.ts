import type { ProposalQuery, ProposalStatus } from '@elswarm/shared';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { ProposalModel, TRANSITIONS, type ProposalDoc } from './proposal.model.ts';

export type NewProposal = Pick<
  ProposalDoc,
  'action' | 'preview' | 'reason' | 'hash' | 'expiresAt'
> & { organizationId: string; eventId: string; by: string; replaces?: Types.ObjectId };

export async function insert(
  { by, ...values }: NewProposal,
  session: ClientSession,
): Promise<ProposalDoc> {
  const [created] = await ProposalModel.create(
    [{ ...values, status: 'pending', history: [{ status: 'pending', at: new Date(), by }] }],
    { session },
  );
  if (!created) throw new Error('MongoDB returned no proposal');
  return created.toObject();
}

export async function find(
  organizationId: string,
  proposalId: string,
  session: ClientSession | null = null,
): Promise<ProposalDoc | null> {
  return ProposalModel.findOne({ organizationId, _id: proposalId })
    .session(session)
    .lean<ProposalDoc>();
}

/** Newest first. */
export async function list(
  organizationId: string,
  { status, eventId }: Pick<ProposalQuery, 'status' | 'eventId'>,
  page: Page,
): Promise<ProposalDoc[]> {
  return ProposalModel.find({
    organizationId,
    ...(status && { status }),
    ...(eventId && { eventId }),
    ...startingAfter<ProposalDoc>('createdAt', page.after, 'down'),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(page.limit)
    .lean<ProposalDoc[]>();
}

/** The oldest ones that are still in this state, for housekeeping. */
export async function listOpen(
  organizationId: string,
  status: 'pending' | 'approved',
  before: Date,
): Promise<ProposalDoc[]> {
  return ProposalModel.find({
    organizationId,
    status,
    createdAt: mongoose.trusted({ $lt: before }),
  })
    .sort({ createdAt: 1 })
    .limit(200)
    .lean<ProposalDoc[]>();
}

type Changes = Partial<Pick<ProposalDoc, 'approvedBy' | 'approvedHash' | 'problem' | 'replacedBy'>>;

/** The only way to change a proposal. Returns null when somebody else moved it first. */
export async function move(
  doc: ProposalDoc,
  to: ProposalStatus,
  by: string,
  changes: Changes,
  session: ClientSession,
): Promise<ProposalDoc | null> {
  if (!TRANSITIONS[doc.status].includes(to)) {
    throw new Error(`A proposal cannot go from ${doc.status} to ${to}`);
  }
  return ProposalModel.findOneAndUpdate(
    { organizationId: doc.organizationId, _id: doc._id, status: doc.status },
    { $set: { ...changes, status: to }, $push: { history: { status: to, at: new Date(), by } } },
    { session, returnDocument: 'after', runValidators: true },
  ).lean<ProposalDoc>();
}
