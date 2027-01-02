import type { Embedder } from '../agents/embedder.ts';
import type { EmailSender } from '../email/email-sender.ts';
import type { Logger } from '../lib/logger.ts';
import type { PhoneService } from '../phone/phone.ts';
import { carryOut } from '../modules/approvals/carry-out.ts';
import { sealAuditLog } from '../modules/audit/seal.ts';
import type { CallLinks } from '../modules/calls/call-links.ts';
import { createDialJob } from '../modules/calls/dial.ts';
import { createFileCheck } from '../modules/files/check-file.ts';
import type { FileStorage } from '../modules/files/file-storage.ts';
import type { VirusScanner } from '../modules/files/virus-scanner.ts';
import { createEmbedJob } from '../modules/helpline/helpline.service.ts';
import { createImportJob } from '../modules/imports/run-import.ts';
import type { MailLinks } from '../modules/messages/mail-links.ts';
import { createCampaignJob } from '../modules/messages/send-campaign.ts';
import { createRefundJob } from '../modules/payments/refund.ts';
import type { PaymentProvider } from '../payments/provider.ts';
import { createTicketJob } from '../modules/tickets/send-ticket.ts';
import { keepHouse } from './housekeeping.ts';
import type { JobSender } from './job-sender.ts';
import type { Processors } from './workers.ts';

type Options = {
  jobs: JobSender;
  logger: Logger;
  email: EmailSender | null;
  files: FileStorage;
  scan: VirusScanner | null;
  embed?: Embedder | null;
  links: MailLinks;
  phone: PhoneService | null;
  callLinks: CallLinks;
  payments?: PaymentProvider | null;
};

/** What each kind of job does. */
export function createProcessors({
  jobs,
  logger,
  email,
  files,
  scan,
  embed = null,
  links,
  phone,
  callLinks,
  payments = null,
}: Options): Processors {
  const embedArticles = createEmbedJob(embed);
  return {
    'proposal.carry-out': ({ organizationId, proposalId }) =>
      carryOut(organizationId, proposalId, jobs),
    'campaign.send': createCampaignJob({ jobs, email, links }),
    'calls.dial': createDialJob({ jobs, phone, links: callLinks, logger }),
    'ticket.send': createTicketJob({ email, links }),
    'payment.refund': createRefundJob(payments),
    'file.check': createFileCheck({ storage: files, scan }),
    'import.step': createImportJob({ storage: files }),
    'articles.embed': ({ organizationId, eventId }) => embedArticles({ organizationId, eventId }),
    housekeeping: () => keepHouse({ jobs, hasEmail: email !== null, payments, logger }),
    'audit.seal': () => sealAuditLog(logger),
  };
}
