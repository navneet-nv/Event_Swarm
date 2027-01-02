import {
  CALL_STATUSES,
  EXPENSE_STATUSES,
  FILE_STATUSES,
  IMPORT_STATUSES,
  MAX_FILE_BYTES,
  PAYMENT_STATUSES,
  REGISTRATION_STATUSES,
  SCAN_RESULTS,
  SPONSOR_STAGES,
} from '@elswarm/shared';
import mongoose from 'mongoose';
import { NEEDS_APPROVAL, TRANSITIONS } from '../modules/approvals/proposal.model.ts';
import { REFUND_STATUSES } from '../modules/payments/payment.models.ts';
import { CALL_LIST_STATUSES } from '../modules/calls/call.models.ts';
import { CAMPAIGN_STATUSES, DELIVERY_STATUSES } from '../modules/messages/campaign.models.ts';

/** Every step that a proposal may take, such as "pending approved". */
const STEPS = Object.entries(TRANSITIONS).flatMap(([from, list]) =>
  list.map((to) => `${from} ${to}`),
);
const stateAt = (n: unknown) => ({ $arrayElemAt: ['$history.status', n] });

/** Kept by MongoDB itself, whoever writes: our code, a script or somebody in the Atlas website. */
const RULES: Record<string, Record<string, unknown>> = {
  Event: {
    $and: [{ organizationId: { $type: 'objectId' } }, { $expr: { $gt: ['$endsAt', '$startsAt'] } }],
  },
  Room: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  Person: { organizationId: { $type: 'objectId' }, name: { $type: 'string' } },
  Revision: { organizationId: { $type: 'objectId' }, number: { $gte: 1 } },
  Session: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      { status: { $in: ['draft', 'published', 'cancelled'] } },
      { $expr: { $gt: ['$endsAt', '$startsAt'] } },
    ],
  },
  Invitation: {
    organizationId: { $type: 'objectId' },
    // A hash, never the secret itself
    tokenHash: { $regex: '^[0-9a-f]{64}$' },
    status: { $in: ['open', 'accepted', 'revoked'] },
  },
  // Its history has to be a way that exists, and only a person can have approved it
  Proposal: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      { hash: { $regex: '^[0-9a-f]{64}$' } },
      { $expr: { $eq: [stateAt(0), 'pending'] } },
      { $expr: { $eq: [stateAt(-1), '$status'] } },
      {
        $expr: {
          $allElementsTrue: {
            $map: {
              input: { $range: [1, { $size: '$history' }] },
              as: 'n',
              in: {
                $in: [
                  { $concat: [stateAt({ $subtract: ['$$n', 1] }), ' ', stateAt('$$n')] },
                  STEPS,
                ],
              },
            },
          },
        },
      },
      {
        $or: [
          { status: { $nin: [...NEEDS_APPROVAL] } },
          { approvedBy: { $type: 'objectId' }, $expr: { $eq: ['$approvedHash', '$hash'] } },
        ],
      },
    ],
  },
  File: {
    organizationId: { $type: 'objectId' },
    status: { $in: [...FILE_STATUSES] },
    size: { $gte: 1, $lte: MAX_FILE_BYTES },
  },
  Import: {
    organizationId: { $type: 'objectId' },
    status: { $in: [...IMPORT_STATUSES] },
  },
  ImportRow: { organizationId: { $type: 'objectId' }, importId: { $type: 'objectId' } },
  AccessKey: {
    organizationId: { $type: 'objectId' },
    userId: { $type: 'objectId' },
    // A hash, never the key itself
    keyHash: { $regex: '^[0-9a-f]{64}$' },
  },
  FailedJob: { organizationId: { $type: 'objectId' }, name: { $type: 'string' } },
  Campaign: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    status: { $in: [...CAMPAIGN_STATUSES] },
  },
  Delivery: {
    organizationId: { $type: 'objectId' },
    campaignId: { $type: 'objectId' },
    status: { $in: [...DELIVERY_STATUSES] },
  },
  CallList: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    status: { $in: [...CALL_LIST_STATUSES] },
  },
  Call: {
    organizationId: { $type: 'objectId' },
    listId: { $type: 'objectId' },
    status: { $in: [...CALL_STATUSES] },
  },
  TicketType: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      { taken: { $gte: 0 } },
    ],
  },
  RegistrationForm: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  Registration: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    ticketTypeId: { $type: 'objectId' },
    status: { $in: [...REGISTRATION_STATUSES] },
  },
  Payment: {
    organizationId: { $type: 'objectId' },
    registrationId: { $type: 'objectId' },
    amountPaise: { $gte: 100 },
    status: { $in: [...PAYMENT_STATUSES] },
  },
  Refund: {
    organizationId: { $type: 'objectId' },
    registrationId: { $type: 'objectId' },
    amountPaise: { $gte: 100 },
    status: { $in: [...REFUND_STATUSES] },
  },
  Door: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    // A hash, never the key itself
    keyHash: { $regex: '^[0-9a-f]{64}$' },
  },
  Scan: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    doorId: { $type: 'objectId' },
    result: { $in: [...SCAN_RESULTS] },
  },
  Contest: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      // Two different people, so an array without doubles
      {
        $expr: { $eq: [{ $size: '$confirmedBy' }, { $size: { $setUnion: ['$confirmedBy', []] } }] },
      },
    ],
  },
  Team: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  Judge: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    // A hash, never the key itself
    keyHash: { $regex: '^[0-9a-f]{64}$' },
  },
  Score: {
    organizationId: { $type: 'objectId' },
    judgeId: { $type: 'objectId' },
    teamId: { $type: 'objectId' },
  },
  Feedback: {
    organizationId: { $type: 'objectId' },
    registrationId: { $type: 'objectId' },
    stars: { $gte: 1, $lte: 5 },
  },
  BudgetLine: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    plannedPaise: { $gte: 0 },
  },
  Expense: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      { amountPaise: { $gte: 1 }, status: { $in: [...EXPENSE_STATUSES] } },
      // Nothing is approved or paid that nobody has decided about
      { $or: [{ status: 'requested' }, { decidedBy: { $type: 'objectId' } }] },
    ],
  },
  Sponsor: {
    organizationId: { $type: 'objectId' },
    eventId: { $type: 'objectId' },
    amountPaise: { $gte: 0 },
    stage: { $in: [...SPONSOR_STAGES] },
  },
  Issue: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  SeenProblem: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  Suppression: { organizationId: { $type: 'objectId' }, address: { $type: 'string' } },
  AuditSeal: { hash: { $regex: '^[0-9a-f]{64}$' } },
  AuditEntry: { organizationId: { $type: 'objectId' }, actor: { $type: 'string' } },
};

export async function applyCollectionRules(): Promise<void> {
  for (const [name, validator] of Object.entries(RULES)) {
    const model = mongoose.model(name);
    await model.createCollection();
    await mongoose.connection.db?.command({
      collMod: model.collection.collectionName,
      validator,
      validationLevel: 'strict',
      validationAction: 'error',
    });
  }
}
