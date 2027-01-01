import type { EmailSender } from '../email/email-sender.ts';
import type { Logger } from '../lib/logger.ts';
import { carryOut } from '../modules/approvals/carry-out.ts';
import { sealAuditLog } from '../modules/audit/seal.ts';
import { createFileCheck } from '../modules/files/check-file.ts';
import type { FileStorage } from '../modules/files/file-storage.ts';
import type { VirusScanner } from '../modules/files/virus-scanner.ts';
import { createImportJob } from '../modules/imports/run-import.ts';
import { createCampaignJob } from '../modules/messages/send-campaign.ts';
import { keepHouse } from './housekeeping.ts';
import type { JobSender } from './job-sender.ts';
import type { Processors } from './workers.ts';

type Options = {
  jobs: JobSender;
  logger: Logger;
  email: EmailSender | null;
  files: FileStorage;
  scan: VirusScanner | null;
};

/** What each kind of job does. */
export function createProcessors({ jobs, logger, email, files, scan }: Options): Processors {
  return {
    'proposal.carry-out': ({ organizationId, proposalId }) => carryOut(organizationId, proposalId),
    'campaign.send': createCampaignJob({ jobs, email }),
    'file.check': createFileCheck({ storage: files, scan }),
    'import.step': createImportJob({ storage: files }),
    housekeeping: () => keepHouse(jobs),
    'audit.seal': () => sealAuditLog(logger),
  };
}
