import type { Action, Permission, Preview } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { createCallList, previewCalls, requireCallHours } from '../calls/call.service.ts';
import * as events from '../events/event.repo.ts';
import { createCampaign, previewMessage } from '../messages/campaign.service.ts';
import { createRefund, previewRefund } from '../payments/payment.service.ts';
import { applyChanges, previewChanges } from '../schedule/schedule.service.ts';

export type Afterwards = (jobs: Pick<JobSender, 'addOrLater'>) => Promise<void>;

type Kind<A extends Action, P extends Preview> = {
  /** Who may approve it. */
  approve: Permission;
  /** A service that has to be connected before anybody can approve it. */
  needs?: 'email' | 'phone' | 'payments';
  /** Throws when it must not happen at this moment, for a reason that passes by itself. */
  requireNow?: (org: OrgContext, eventId: string) => Promise<void>;
  /**
   * Shows exactly what would happen, and throws an AppError if it is not allowed or not possible.
   * Nothing may change.
   */
  preview: (org: OrgContext, eventId: string, action: A) => Promise<P>;
  /** True when the data it was made for has changed since. */
  isOutdated: (
    organizationId: string,
    eventId: string,
    action: A,
    session?: ClientSession,
  ) => Promise<boolean>;
  /**
   * Does it, with the same checks as the preview. Everything has to be in this transaction: together
   * with the new state of the proposal it happens once or not at all. What it returns is asked for after
   * that: a job must not begin before the work for it is saved.
   */
  carryOut: (
    org: OrgContext,
    eventId: string,
    action: A,
    session: ClientSession,
  ) => Promise<Afterwards | void>;
};

type Registry = {
  [K in Action['kind']]: Kind<Extract<Action, { kind: K }>, Extract<Preview, { kind: K }>>;
};

/** Everything that can be proposed. A new kind needs a payload in packages/shared and an entry here. */
const REGISTRY: Registry = {
  'schedule.apply_changes': {
    approve: 'messages:approve',
    preview: async (org, eventId, action) => ({
      kind: action.kind,
      changes: await previewChanges(org, eventId, action),
    }),
    isOutdated: async (organizationId, eventId, action, session) => {
      const event = await events.findEvent(organizationId, eventId, session);
      return event?.scheduleVersion !== action.scheduleVersion;
    },
    carryOut: async (org, eventId, action, session) => {
      await applyChanges(org, eventId, action, session);
    },
  },
  'message.send_campaign': {
    approve: 'messages:approve',
    needs: 'email',
    preview: previewMessage,
    // It names its people one by one, so nothing that changes can send it to somebody else
    isOutdated: () => Promise.resolve(false),
    carryOut: async (org, eventId, { subject, text, personIds }, session) => {
      const campaignId = await createCampaign(org, { eventId, subject, text, personIds }, session);
      return (jobs) =>
        jobs.addOrLater('campaign.send', { organizationId: org.id, campaignId, part: 1 });
    },
  },
  'phone.start_calls': {
    approve: 'messages:approve',
    needs: 'phone',
    requireNow: requireCallHours,
    preview: previewCalls,
    isOutdated: () => Promise.resolve(false),
    carryOut: async (org, eventId, action, session) => {
      const listId = await createCallList(org, eventId, action, session);
      return (jobs) => jobs.addOrLater('calls.dial', { organizationId: org.id, listId, round: 1 });
    },
  },
  'payment.refund': {
    approve: 'money:approve',
    needs: 'payments',
    preview: previewRefund,
    isOutdated: () => Promise.resolve(false),
    carryOut: async (org, eventId, action, session) => {
      const refundId = await createRefund(org, eventId, action, session);
      return (jobs) => jobs.addOrLater('payment.refund', { organizationId: org.id, refundId });
    },
  },
};

/** The caller has the action of the same kind, which the types cannot see through an index. */
export const kindOf = (action: Action) => REGISTRY[action.kind] as Kind<Action, Preview>;
