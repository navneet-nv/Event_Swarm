import {
  CreatedInvitationSchema,
  CreateInvitationSchema,
  InvitationListSchema,
  MemberListSchema,
  MemberSchema,
  UpdateMemberSchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as invitations from './invitation.service.ts';
import * as members from './member.service.ts';

const allow = 'members:manage';

/** Who belongs to an organisation. */
export function addMemberRoutes(route: OrgEndpoints): void {
  route.get(
    '/members',
    { summary: 'List members', allow, response: MemberListSchema },
    async ({ org }) => ({ data: await members.listMembers(org) }),
  );
  route.patch(
    '/members/:userId',
    {
      summary: 'Change the role of a member',
      allow,
      body: UpdateMemberSchema,
      response: MemberSchema,
    },
    ({ org, params, body }) => members.updateMember(org, params.userId, body),
  );
  route.delete('/members/:userId', { summary: 'Remove a member', allow }, ({ org, params }) =>
    members.removeMember(org, params.userId),
  );
  route.delete(
    '/membership',
    { summary: 'Leave the organisation', allow: 'every member' },
    ({ org }) => members.leave(org),
  );

  route.get(
    '/invitations',
    { summary: 'List open invitations', allow, response: InvitationListSchema },
    async ({ org }) => ({ data: await invitations.listInvitations(org) }),
  );
  route.post(
    '/invitations',
    {
      summary: 'Invite somebody. Only this answer has the token of the link',
      allow,
      body: CreateInvitationSchema,
      response: CreatedInvitationSchema,
      status: 201,
      // Repeating is safe anyway: a new invitation replaces the one before
      notRepeatable: 'The answer has the secret of the link, which is never stored',
    },
    ({ org, body }) => invitations.createInvitation(org, body),
  );
  route.delete(
    '/invitations/:invitationId',
    { summary: 'Take back an invitation', allow },
    ({ org, params }) => invitations.revokeInvitation(org, params.invitationId),
  );
}
