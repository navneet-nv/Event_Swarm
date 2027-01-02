import { closeSilentRuns } from '../agents/runner.ts';
import { close, isOver } from '../modules/approvals/proposal.service.ts';
import * as proposals from '../modules/approvals/proposal.repo.ts';
import * as calls from '../modules/calls/call.repo.ts';
import * as files from '../modules/files/file.repo.ts';
import * as imports from '../modules/imports/import.repo.ts';
import * as campaigns from '../modules/messages/campaign.repo.ts';
import * as organizations from '../modules/organizations/organization.repo.ts';
import { eraseOld } from '../modules/attendee/erase.ts';
import { lookAfterPlaces } from '../modules/tickets/register.ts';
import type { Logger } from '../lib/logger.ts';
import { listWaitingRefunds } from '../modules/payments/payment.repo.ts';
import { checkOpenOrders } from '../modules/payments/payment.service.ts';
import type { PaymentProvider } from '../payments/provider.ts';
import type { JobSender } from './job-sender.ts';

const MINUTE_MS = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);

/**
 * The database knows what has to be done; the queue only makes it quick. This brings back what the
 * queue lost, and closes proposals whose time is over.
 */
type Options = {
  jobs: Pick<JobSender, 'add' | 'addOrLater'>;
  hasEmail: boolean;
  payments: PaymentProvider | null;
  logger: Logger;
};

/** See above. One after the other for each organisation. */
export async function keepHouse(using: Options): Promise<void> {
  const { jobs, payments, logger } = using;
  for (const organizationId of await organizations.listIds()) {
    for (const doc of await proposals.listOpen(organizationId, 'pending', new Date())) {
      if (await isOver(doc)) await close(doc);
    }
    for (const doc of await proposals.listOpen(organizationId, 'approved', ago(MINUTE_MS))) {
      const proposalId = doc._id.toString();
      await jobs.add('proposal.carry-out', { organizationId, proposalId });
    }
    for (const doc of await files.listOlder(organizationId, 'checking', ago(MINUTE_MS))) {
      await jobs.add('file.check', { organizationId, fileId: doc._id.toString() });
    }
    await closeSilentRuns(organizationId);
    await eraseOld(organizationId);
    await lookAfterPlaces(organizationId, using);
    if (payments) {
      await checkOpenOrders(organizationId, { provider: payments, jobs, logger }).catch(
        (error: unknown) => logger.error({ err: error }, 'open payments could not be checked'),
      );
    }
    for (const { _id } of await listWaitingRefunds(organizationId, ago(MINUTE_MS))) {
      await jobs.add('payment.refund', { organizationId, refundId: _id.toString() });
    }
    // Its address is not good any more, so the content will never come
    await files.removeWaiting(organizationId, ago(10 * MINUTE_MS));
    for (const doc of await imports.listSilent(organizationId, ago(MINUTE_MS))) {
      const importId = doc._id.toString();
      await jobs.add('import.step', { organizationId, importId, round: doc.round });
    }
    for (const doc of await campaigns.listSilent(organizationId, ago(10 * MINUTE_MS))) {
      const campaignId = doc._id.toString();
      // A part of its own, because the ID of the lost one may still be taken
      await jobs.add('campaign.send', { organizationId, campaignId, part: Date.now() });
    }
    for (const doc of await calls.listSilent(organizationId, ago(MINUTE_MS))) {
      const listId = doc._id.toString();
      await jobs.add('calls.dial', { organizationId, listId, round: Date.now() });
    }
  }
}
