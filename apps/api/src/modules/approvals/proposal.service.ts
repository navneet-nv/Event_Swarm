import {
  can,
  type Action,
  type CreateProposal,
  type Proposal,
  type ProposalQuery,
  type ReplaceProposal,
} from '@elswarm/shared';
import { Types, type ClientSession } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, forbidden, notFound, unavailable } from '../../lib/errors.ts';
import { hashOf } from '../../lib/hash.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { actorNames } from '../audit/actors.ts';
import * as audit from '../audit/audit.repo.ts';
import { requireNotStopped } from '../stop-switch/stop-switch.service.ts';
import type { ProposalDoc } from './proposal.model.ts';
import * as proposals from './proposal.repo.ts';
import { kindOf } from './registry.ts';

const LIFETIME_MS = 24 * 60 * 60 * 1000;

type Content = Pick<ProposalDoc, 'action' | 'preview'> & {
  organizationId: { toString(): string };
  eventId: { toString(): string };
};
/** Of everything that decides what will happen, and where. */
export const contentHash = ({ organizationId, eventId, action, preview }: Content) =>
  hashOf({
    organizationId: organizationId.toString(),
    eventId: eventId.toString(),
    action,
    preview,
  });

/** Too old, or the data it was made for has changed. The state follows when somebody writes it down. */
export async function isOver(doc: ProposalDoc, session?: ClientSession): Promise<boolean> {
  if (doc.expiresAt <= new Date()) return true;
  const { organizationId, eventId, action } = doc;
  return kindOf(action).isOutdated(organizationId.toString(), eventId.toString(), action, session);
}

async function toProposals(docs: ProposalDoc[]): Promise<Proposal[]> {
  const nameOf = await actorNames(docs.flatMap(({ history }) => history.map(({ by }) => by)));
  return Promise.all(
    docs.map(async (doc) => ({
      id: doc._id.toString(),
      eventId: doc.eventId.toString(),
      action: doc.action,
      preview: doc.preview,
      reason: doc.reason,
      hash: doc.hash,
      // Nobody should look at a button that cannot work, also before the clean-up came by
      status: doc.status === 'pending' && (await isOver(doc)) ? 'expired' : doc.status,
      history: doc.history.map(({ status, at, by }) => ({
        status,
        at: at.toISOString(),
        by: nameOf(by),
      })),
      problem: doc.problem,
      expiresAt: doc.expiresAt.toISOString(),
      replaces: doc.replaces?.toString() ?? null,
      replacedBy: doc.replacedBy?.toString() ?? null,
    })),
  );
}

async function toProposal(doc: ProposalDoc): Promise<Proposal> {
  const [proposal] = await toProposals([doc]);
  if (!proposal) throw new Error('One proposal in, none out');
  return proposal;
}

async function save(
  org: OrgContext,
  eventId: string,
  input: ReplaceProposal,
  by: string,
  then: (created: ProposalDoc, session: ClientSession) => Promise<void> = async () => {},
  replaces?: Types.ObjectId,
): Promise<Proposal> {
  const { action, reason } = input;
  const preview = await kindOf(action).preview(org, eventId, action);
  const content = { organizationId: org.id, eventId, action, preview };
  const created = await inTransaction(async (session) => {
    const doc = await proposals.insert(
      {
        ...content,
        reason,
        by,
        hash: contentHash(content),
        expiresAt: new Date(Date.now() + LIFETIME_MS),
        ...(replaces && { replaces }),
      },
      session,
    );
    await audit.append(
      {
        organizationId: org.id,
        actor: by,
        action: 'proposal.created',
        subjectId: doc._id.toString(),
        details: {
          kind: action.kind,
          hash: doc.hash,
          ...(by !== org.userId && { for: org.userId }),
        },
      },
      session,
    );
    await then(doc, session);
    return doc;
  });
  return toProposal(created);
}

/** `by` is an "agent:name" when an agent suggests it for the person in `org`. */
export function propose(
  org: OrgContext,
  { eventId, ...input }: CreateProposal,
  by: string = org.userId,
): Promise<Proposal> {
  return save(org, eventId, input, by);
}

export async function listProposals(org: OrgContext, query: ProposalQuery) {
  const { docs, nextCursor } = await readPage(
    query,
    (doc: ProposalDoc) => doc.createdAt,
    (page) => proposals.list(org.id, query, page),
  );
  const data = await toProposals(docs);
  // One that ran out a moment ago is still saved as pending
  return {
    data: data.filter(({ status }) => !query.status || status === query.status),
    nextCursor,
  };
}

async function requireProposal(org: OrgContext, proposalId: string): Promise<ProposalDoc> {
  const found = await proposals.find(org.id, proposalId);
  if (!found) throw notFound();
  return found;
}

export async function getProposal(org: OrgContext, proposalId: string): Promise<Proposal> {
  return toProposal(await requireProposal(org, proposalId));
}

const decided = () => conflict('already-decided', 'Somebody already decided about this.');

/** One that still waits for an answer. */
async function requirePending(org: OrgContext, proposalId: string): Promise<ProposalDoc> {
  const doc = await requireProposal(org, proposalId);
  if (doc.status !== 'pending') throw decided();
  if (await isOver(doc)) {
    await close(doc);
    throw conflict(
      'proposal-expired',
      'This is out of date: it is older than a day, or something changed since. Ask for a new one.',
    );
  }
  return doc;
}

/** Writes down that the time is over. */
export async function close(doc: ProposalDoc): Promise<void> {
  await inTransaction(async (session) => {
    const moved = await proposals.move(doc, 'expired', 'system', {}, session);
    if (moved) await note(moved, 'system', session);
  });
}

/** The audit entry for where a proposal is now. */
export async function note(doc: ProposalDoc, actor: string, session: ClientSession): Promise<void> {
  const { kind } = doc.action;
  await audit.append(
    {
      organizationId: doc.organizationId.toString(),
      actor,
      action: `proposal.${doc.status}`,
      subjectId: doc._id.toString(),
      details: { kind, hash: doc.hash, ...(doc.problem && { problem: doc.problem }) },
    },
    session,
  );
}

function requireMayDecide(org: OrgContext, action: Action): void {
  if (!can(org.role, kindOf(action).approve)) {
    throw forbidden('Your role does not allow you to decide about this.');
  }
}

const MISSING = {
  email: 'No email service is connected, so this cannot be sent. You can copy the text.',
  phone: 'No phone service is connected, so nobody can be called. You can practise the call.',
  payments: 'No payment service is connected, so no money can be sent back.',
};

/** Says yes to exactly the content with this hash. Carrying it out is the work of a job. */
export async function approve(
  org: OrgContext,
  proposalId: string,
  hash: string,
  connected: Record<'email' | 'phone' | 'payments', boolean>,
): Promise<Proposal> {
  const doc = await requirePending(org, proposalId);
  requireMayDecide(org, doc.action);
  const { needs, requireNow } = kindOf(doc.action);
  // Better now than a message that looks approved and never goes out
  if (needs && !connected[needs]) {
    throw unavailable(MISSING[needs]);
  }
  await requireNow?.(org, doc.eventId.toString());
  if (hash !== doc.hash || hash !== contentHash(doc)) {
    throw conflict('not-what-you-saw', 'This is not what you looked at. Open it again.');
  }
  const approved = await inTransaction(async (session) => {
    await requireNotStopped(org.id);
    const moved = await proposals.move(
      doc,
      'approved',
      org.userId,
      { approvedBy: new Types.ObjectId(org.userId), approvedHash: hash },
      session,
    );
    if (!moved) throw decided();
    await note(moved, org.userId, session);
    return moved;
  });
  return toProposal(approved);
}

export async function reject(
  org: OrgContext,
  proposalId: string,
  reason: string,
): Promise<Proposal> {
  const doc = await requirePending(org, proposalId);
  requireMayDecide(org, doc.action);
  const rejected = await inTransaction(async (session) => {
    const problem = reason || null;
    const moved = await proposals.move(doc, 'rejected', org.userId, { problem }, session);
    if (!moved) throw decided();
    await note(moved, org.userId, session);
    return moved;
  });
  return toProposal(rejected);
}

/** An edit: a new proposal takes the place of the old one, whose content stays as it was. */
export async function replace(
  org: OrgContext,
  proposalId: string,
  input: ReplaceProposal,
): Promise<Proposal> {
  const old = await requirePending(org, proposalId);
  if (old.action.kind !== input.action.kind) {
    throw badRequest('An edit cannot make it another kind of action.');
  }
  const closeOld = async (created: ProposalDoc, session: ClientSession) => {
    const changes = { replacedBy: created._id };
    const moved = await proposals.move(old, 'replaced', org.userId, changes, session);
    if (!moved) throw decided();
    await note(moved, org.userId, session);
  };
  return save(org, old.eventId.toString(), input, org.userId, closeOld, old._id);
}
