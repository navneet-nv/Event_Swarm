import type { EmailSender } from '../email/email-sender.ts';
import type { Logger } from '../lib/logger.ts';
import { carryOut } from '../modules/approvals/carry-out.ts';
import { sealAuditLog } from '../modules/audit/seal.ts';
import { createCampaignJob } from '../modules/messages/send-campaign.ts';
import { keepHouse } from './housekeeping.ts';
import type { JobSender } from './job-sender.ts';
import type { Processors } from './workers.ts';

type Options = { jobs: JobSender; logger: Logger; email: EmailSender | null };

/** What each kind of job does. */
export function createProcessors({ jobs, logger, email }: Options): Processors {
  return {
    'proposal.carry-out': ({ organizationId, proposalId }) => carryOut(organizationId, proposalId),
    'campaign.send': createCampaignJob({ jobs, email }),
    housekeeping: () => keepHouse(jobs),
    'audit.seal': () => sealAuditLog(logger),
  };
}
