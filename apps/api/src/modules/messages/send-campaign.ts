import { setTimeout as sleep } from 'node:timers/promises';
import { fillPlaceholders } from '@elswarm/shared';
import type { Email, EmailSender, SendResult } from '../../email/email-sender.ts';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { JobData } from '../../jobs/jobs.ts';
import { inTransaction } from '../../lib/db.ts';
import { notFound, unavailable } from '../../lib/errors.ts';
import * as audit from '../audit/audit.repo.ts';
import { getStopState } from '../stop-switch/stop-switch.service.ts';
import { findEvent } from '../events/event.repo.ts';
import { findById as findOrganization } from '../organizations/organization.repo.ts';
import { findById as findUser } from '../users/user.repo.ts';
import type { CampaignDoc, DeliveryDoc } from './campaign.models.ts';
import * as campaigns from './campaign.repo.ts';
import type { Scope } from './campaign.repo.ts';
import type { MailLinks } from './mail-links.ts';
import { suppressedOf } from './suppression.ts';

/** Emails in one job. Small, so that the next campaign in the queue does not wait for long. */
const PART = 50;
const AT_ONCE = 5;
const MAX_ATTEMPTS = 5;
const SEND_TIMEOUT_MS = 30_000;
const MINUTE_MS = 60_000;

type Letterhead = {
  organization: string;
  event: string;
  slug: string | null;
  replyTo: string | null;
  links: MailLinks;
};

/** What is the same in every email of a campaign. */
async function letterheadOf({ organizationId, eventId, by }: CampaignDoc) {
  const [organization, event, user] = await Promise.all([
    findOrganization(organizationId.toString()),
    findEvent(organizationId.toString(), eventId.toString()),
    findUser(by.toString()),
  ]);
  if (!organization || !event) throw notFound('The event does not exist any more.');
  return {
    organization: organization.name,
    event: event.name,
    slug: event.status === 'published' ? (event.slug ?? null) : null,
    // Whoever approved it gets the answers
    replyTo: user?.email || null,
  };
}

type Options = {
  jobs: Pick<JobSender, 'add'>;
  email: EmailSender | null;
  links: MailLinks;
  /** An attempt that is older than this has lost its worker. Longer than any attempt can take. */
  staleMs?: number;
};

/** Spreads work over time: each call waits for the next free moment. */
function createPacer(perSecond: number): () => Promise<void> {
  let next = 0;
  return async () => {
    const now = Date.now();
    const mine = Math.max(now, next);
    next = mine + 1000 / perSecond;
    if (mine > now) await sleep(mine - now);
  };
}

/** The email for one person. The organisation is in front, because nobody knows EL Swarm. */
function write(
  { subject, text }: CampaignDoc,
  { _id, organizationId, name, address }: DeliveryDoc,
  { organization, event, slug, replyTo, links }: Letterhead,
): Email {
  const values = { name, event, link: links.event(slug) };
  const { page, button } = links.unsubscribe(organizationId.toString(), address);
  const footer = `${organization} sent this to you because you are part of ${event}.\nNo more emails from them: ${page}`;
  return {
    key: _id.toString(),
    to: address,
    subject: fillPlaceholders(subject, values),
    text: `${fillPlaceholders(text, values)}\n\n--\n${footer}`,
    fromName: organization,
    ...(replyTo && { replyTo }),
    unsubscribeUrl: button,
    tags: { org: organizationId.toString(), delivery: _id.toString() },
  };
}

async function ask(email: EmailSender, message: Email) {
  const timer = new AbortController();
  const late = sleep(SEND_TIMEOUT_MS, undefined, { signal: timer.signal }).then(() => {
    throw new Error('The email service did not answer');
  });
  try {
    return await Promise.race([email.send(message), late]);
  } finally {
    timer.abort();
    late.catch(() => undefined); // It lost the race
  }
}

function outcomeOf(result: SendResult, { attempts }: DeliveryDoc) {
  switch (result.kind) {
    case 'sent':
      return { status: 'sent', providerId: result.providerId } as const;
    case 'refused':
      return { status: 'failed', problem: result.reason } as const;
    case 'later': {
      if (attempts >= MAX_ATTEMPTS) return { status: 'failed', problem: result.reason } as const;
      const notBefore = new Date(Date.now() + attempts * MINUTE_MS);
      return { status: 'pending', problem: result.reason, notBefore } as const;
    }
  }
}

/**
 * Sends one part of a campaign and asks for the next. Each person has a saved state, which changes
 * before and after the service is asked, so that a worker can die at any point and nobody gets the
 * message twice. Whoever was in between at that moment is marked as unknown.
 */
export function createCampaignJob({ jobs, email, links, staleMs = 2 * MINUTE_MS }: Options) {
  const pace = email && createPacer(email.perSecond);

  return async ({ organizationId, campaignId, part }: JobData<'campaign.send'>): Promise<void> => {
    const scope: Scope = { organizationId, campaignId };
    const campaign = await campaigns.find(scope);
    if (campaign?.status !== 'sending') return;
    if (!email || !pace) throw unavailable('No email service is connected, so nothing was sent.');
    const letterhead = { ...(await letterheadOf(campaign)), links };
    await campaigns.touch(scope);
    await campaigns.giveUpAttempts(scope, new Date(Date.now() - staleMs));

    let left = PART;
    let isStopped = false;
    const sendSome = async () => {
      while (left > 0 && !isStopped) {
        left -= 1;
        await pace();
        const stop = await getStopState(organizationId);
        isStopped ||= stop.organization || stop.everywhere;
        if (isStopped) return;
        const delivery = await campaigns.claim(scope);
        if (!delivery) return;
        // They may have had enough since the message was approved
        const unwanted = await suppressedOf(organizationId, [delivery.address]);
        if (unwanted.size > 0) {
          const problem = 'They do not get emails any more.';
          await campaigns.settle(delivery, { status: 'cancelled', problem });
          continue;
        }
        let result: SendResult;
        try {
          result = await ask(email, write(campaign, delivery, letterhead));
        } catch {
          const problem = 'We cannot know if it arrived.';
          await campaigns.settle(delivery, { status: 'unknown', problem });
          continue;
        }
        await campaigns.settle(delivery, outcomeOf(result, delivery));
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, sendSome));

    if (isStopped) {
      await finish(scope, 'stopped');
      return;
    }
    const { pending, attempting } = await campaigns.count(scope);
    if (pending === 0 && attempting === 0) {
      await finish(scope, 'finished');
      return;
    }
    const next = pending > 0 ? await campaigns.nextTime(scope) : new Date(Date.now() + staleMs);
    const wait = Math.max(0, (next?.getTime() ?? 0) - Date.now());
    await jobs.add('campaign.send', { ...scope, part: part + 1 }, wait);
  };
}

async function finish(scope: Scope, status: 'finished' | 'stopped'): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await campaigns.end(scope, status, session))) return;
    await campaigns.cancelPending(scope, session);
    await audit.append(
      {
        organizationId: scope.organizationId,
        actor: 'system',
        action: `campaign.${status}`,
        subjectId: scope.campaignId,
        details: { ...(await campaigns.count(scope, session)) },
      },
      session,
    );
  });
}

/** Judged only when enough was sent to say something. */
const MIN_JUDGED = 50;
const MAX_FAILED_SHARE = 0.04;

/** Ends a campaign whose addresses are bad. To go on would spoil the good name of our own address. */
export async function stopIfUnwanted(scope: Scope): Promise<void> {
  const { sent, delivered, failed } = await campaigns.count(scope);
  const judged = sent + delivered + failed;
  if (judged >= MIN_JUDGED && failed / judged > MAX_FAILED_SHARE) await finish(scope, 'stopped');
}
