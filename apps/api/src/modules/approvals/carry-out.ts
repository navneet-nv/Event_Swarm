import { can, type ProposalStatus } from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { AppError, conflict } from '../../lib/errors.ts';
import { findRole } from '../organizations/membership.repo.ts';
import { requireNotStopped } from '../stop-switch/stop-switch.service.ts';
import * as proposals from './proposal.repo.ts';
import { contentHash, isOver, note } from './proposal.service.ts';
import { kindOf, type Afterwards } from './registry.ts';

/** How a refusal ends. Everything else that an AppError says is a plain failure. */
const ENDS: Record<string, ProposalStatus> = {
  'actions-stopped': 'stopped',
  'proposal-expired': 'expired',
};

/**
 * Does what was approved. Called by a background job, and safe to call again at any time: the effect
 * and the new state are saved together, so it happens once however often this runs.
 */
export async function carryOut(
  organizationId: string,
  proposalId: string,
  jobs: Pick<JobSender, 'addOrLater'>,
): Promise<ProposalStatus | null> {
  let afterwards: Afterwards | undefined;
  try {
    const status = await inTransaction(async (session) => {
      const doc = await proposals.find(organizationId, proposalId, session);
      if (doc?.status !== 'approved') return doc?.status ?? null;

      const { action, approvedBy } = doc;
      if (!approvedBy || doc.approvedHash !== contentHash(doc)) {
        throw conflict('content-changed', 'The content is not what was approved.');
      }
      if (await isOver(doc, session)) {
        throw conflict('proposal-expired', 'Something changed after it was approved.');
      }
      const kind = kindOf(action);
      const userId = approvedBy.toString();
      const role = await findRole(organizationId, userId, session);
      if (!role || !can(role, kind.approve)) {
        throw conflict('approver-left', 'The person who approved it may not do that any more.');
      }
      // Last, and outside the transaction, which would only see how it was when it began
      await requireNotStopped(organizationId);
      const org = { id: organizationId, role, userId };
      afterwards = (await kind.carryOut(org, doc.eventId.toString(), action, session)) ?? undefined;
      const moved = await proposals.move(doc, 'done', 'system', {}, session);
      if (!moved) throw new Error('A proposal changed inside its own transaction');
      await note(moved, 'system', session);
      return moved.status;
    });
    if (afterwards) await afterwards(jobs);
    return status;
  } catch (error) {
    // Something broke on our side: nothing was saved, and the job tries again
    if (!(error instanceof AppError)) throw error;
    return giveUp(organizationId, proposalId, error);
  }
}

async function giveUp(organizationId: string, proposalId: string, { code, detail }: AppError) {
  return inTransaction(async (session) => {
    const doc = await proposals.find(organizationId, proposalId, session);
    if (doc?.status !== 'approved') return doc?.status ?? null;
    const to = ENDS[code] ?? 'failed';
    const moved = await proposals.move(doc, to, 'system', { problem: detail }, session);
    if (moved) await note(moved, 'system', session);
    return to;
  });
}
