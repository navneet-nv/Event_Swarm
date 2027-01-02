import {
  ApproveProposalSchema,
  CreateProposalSchema,
  ProposalPageSchema,
  ProposalQuerySchema,
  ProposalSchema,
  RejectProposalSchema,
  ReplaceProposalSchema,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './proposal.service.ts';

const one = '/proposals/:proposalId';
// Everybody who may ask for something may see what was asked. Who may decide depends on the kind, so
// that is checked in the service.
const allow = 'agents:ask';
const response = ProposalSchema;

type Connected = Parameters<typeof service.approve>[3];

export function addProposalRoutes(
  route: OrgEndpoints,
  jobs: JobSender,
  connected: Connected,
): void {
  route.get(
    '/proposals',
    {
      summary: 'List proposals, newest first',
      allow,
      query: ProposalQuerySchema,
      response: ProposalPageSchema,
    },
    ({ org, query }) => service.listProposals(org, query),
  );
  route.post(
    '/proposals',
    {
      summary: 'Propose an action. Nothing happens until a person approves it',
      allow,
      body: CreateProposalSchema,
      response,
      status: 201,
    },
    ({ org, body }) => service.propose(org, body),
  );
  route.get(
    one,
    { summary: 'Read a proposal with its full preview', allow, response },
    ({ org, params }) => service.getProposal(org, params.proposalId),
  );
  route.post(
    `${one}/approve`,
    {
      summary: 'Approve exactly this content',
      allow,
      body: ApproveProposalSchema,
      response,
    },
    async ({ org, params: { proposalId }, body }) => {
      const approved = await service.approve(org, proposalId, body.hash, connected);
      await jobs.addOrLater('proposal.carry-out', { organizationId: org.id, proposalId });
      return approved;
    },
  );
  route.post(
    `${one}/reject`,
    { summary: 'Reject a proposal', allow, body: RejectProposalSchema, response },
    ({ org, params, body }) => service.reject(org, params.proposalId, body.reason),
  );
  route.post(
    `${one}/replace`,
    {
      summary: 'Edit a proposal: a new one takes its place',
      allow,
      body: ReplaceProposalSchema,
      response,
      status: 201,
    },
    ({ org, params, body }) => service.replace(org, params.proposalId, body),
  );
}
