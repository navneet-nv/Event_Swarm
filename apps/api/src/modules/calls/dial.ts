import { setTimeout as sleep } from 'node:timers/promises';
import { MAX_CALL_MINUTES } from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { JobData } from '../../jobs/jobs.ts';
import { inTransaction } from '../../lib/db.ts';
import { unavailable } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import type { PhoneService } from '../../phone/phone.ts';
import * as audit from '../audit/audit.repo.ts';
import { findEvent } from '../events/event.repo.ts';
import { suppressedOf } from '../messages/suppression.ts';
import { getStopState } from '../stop-switch/stop-switch.service.ts';
import type { CallLinks } from './call-links.ts';
import type { CallDoc } from './call.models.ts';
import * as calls from './call.repo.ts';
import type { ListScope } from './call.repo.ts';
import { outsideCallHours } from './call.service.ts';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const RING_SECONDS = 35;
/** At the same time, for one list. More would be too many for one small server with other talks. */
const MAX_AT_ONCE = 3;
const MAX_ATTEMPTS = 3;
/** Twilio takes one new call a second. */
const PACE_MS = 1100;
/** How often a list is looked after. Also how soon the stop switch is noticed. */
const LOOK_MS = 3000;
/** Each state that has lasted longer than it can has lost its worker, its server or its phone service. */
const LONGEST_MS = {
  dialing: 2 * MINUTE_MS,
  // It may wait in the queue of the service before it rings
  ringing: 10 * MINUTE_MS,
  talking: (MAX_CALL_MINUTES + 2) * MINUTE_MS,
} as const;
const STOPPED = 'All actions were stopped.';

type Options = {
  jobs: Pick<JobSender, 'add'>;
  phone: PhoneService | null;
  links: CallLinks;
  logger: Logger;
  paceMs?: number;
  lookMs?: number;
  now?: () => Date;
};

/**
 * Looks after one list of calls: starts the next ones, and comes back a few seconds later until all are
 * over. Each call has a saved state, which changes before and after the service is asked. So a worker can
 * die at any point and nobody is called twice.
 */
export function createDialJob(options: Options) {
  const { jobs, phone, links, logger, paceMs = PACE_MS, lookMs = LOOK_MS } = options;
  const now = options.now ?? (() => new Date());

  async function dial(service: PhoneService, call: CallDoc): Promise<void> {
    const scope = { organizationId: call.organizationId.toString(), callId: call._id.toString() };
    // They may have said on another call that they want no more
    const refused = await suppressedOf(scope.organizationId, [call.phone]);
    if (refused.size > 0) {
      const problem = 'They do not want calls any more.';
      await calls.move(scope, ['dialing'], { status: 'cancelled', problem });
      return;
    }
    try {
      const result = await service.dial({
        to: call.phone,
        ...links(scope),
        ringSeconds: RING_SECONDS,
        maxSeconds: MAX_CALL_MINUTES * 60 + 30,
      });
      if (result.kind === 'started') {
        await calls.setProviderId(scope, result.providerId);
        // Unless somebody was quicker and is talking already
        await calls.move(scope, ['dialing'], { status: 'ringing' });
      } else if (result.kind === 'refused' || call.attempts >= MAX_ATTEMPTS) {
        await calls.move(scope, ['dialing'], { status: 'failed', problem: result.reason });
      } else {
        const notBefore = new Date(Date.now() + call.attempts * MINUTE_MS);
        await calls.move(scope, ['dialing'], {
          status: 'waiting',
          problem: result.reason,
          notBefore,
        });
      }
    } catch (error) {
      logger.error({ err: error, callId: scope.callId }, 'a call may or may not have started');
      const problem = 'We do not know whether the phone rang.';
      await calls.move(scope, ['dialing'], { status: 'unknown', problem });
    }
  }

  async function hangUpAll(service: PhoneService, scope: ListScope): Promise<void> {
    for (const { _id, organizationId, providerId } of await calls.listActive(scope)) {
      const call = { organizationId: organizationId.toString(), callId: _id.toString() };
      await calls.move(call, calls.ACTIVE, {
        status: 'cancelled',
        problem: STOPPED,
        endedAt: new Date(),
      });
      if (!providerId) continue;
      await service.hangUp(providerId).catch((error: unknown) => {
        // It ends by itself as well: nobody can talk to us while everything is stopped
        logger.error({ err: error, callId: call.callId }, 'a call could not be ended');
      });
    }
  }

  return async ({ organizationId, listId, round }: JobData<'calls.dial'>): Promise<void> => {
    const scope: ListScope = { organizationId, listId };
    const list = await calls.findList(scope);
    if (list?.status !== 'calling') return;
    if (!phone) throw unavailable('No phone service is connected, so nobody was called.');
    await calls.touch(scope);
    for (const [status, ms] of Object.entries(LONGEST_MS)) {
      await calls.giveUp(scope, status as keyof typeof LONGEST_MS, new Date(Date.now() - ms));
    }
    const isStopped = async () => {
      const stop = await getStopState(organizationId);
      return stop.organization || stop.everywhere;
    };
    const event = await findEvent(organizationId, list.eventId.toString());
    const tooLate = event ? outsideCallHours(event, now()) : 'The event does not exist any more.';
    if (tooLate) await calls.cancelWaiting(scope, tooLate);

    let active = (await calls.listActive(scope)).length;
    while (active < MAX_AT_ONCE && !(await isStopped())) {
      const call = await calls.claim(scope);
      if (!call) break;
      await dial(phone, call);
      active += 1;
      await sleep(paceMs);
    }
    if (await isStopped()) {
      await calls.cancelWaiting(scope, STOPPED);
      await hangUpAll(phone, scope);
      await finish(scope, 'stopped');
      return;
    }
    const { counts } = await calls.count(scope);
    if (counts.waiting + counts.dialing + counts.ringing + counts.talking === 0) {
      await finish(scope, 'finished');
      return;
    }
    await jobs.add('calls.dial', { ...scope, round: round + 1 }, lookMs);
  };
}

async function finish(scope: ListScope, status: 'finished' | 'stopped'): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await calls.endList(scope, status, session))) return;
    const { counts, results } = await calls.count(scope, session);
    await audit.append(
      {
        organizationId: scope.organizationId,
        actor: 'system',
        action: `calls.${status}`,
        subjectId: scope.listId,
        details: { ...counts, results },
      },
      session,
    );
  });
}
