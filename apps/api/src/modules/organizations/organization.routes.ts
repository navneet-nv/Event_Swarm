import {
  CreateOrganizationSchema,
  InvitationPreviewSchema,
  InvitationTokenSchema,
  OrganizationListSchema,
  OrganizationSchema,
} from '@elswarm/shared';
import type { AuthProvider } from '../../auth/auth-provider.ts';
import type { OrgEndpoints, UserEndpoints } from '../../lib/endpoint.ts';
import { acceptInvitation, previewInvitation } from './invitation.service.ts';
import * as service from './organization.service.ts';

/** For people who are not inside an organisation, or not yet. */
export function addOrganizationRoutes(route: UserEndpoints, auth: AuthProvider): void {
  route.get(
    '/orgs',
    { summary: 'List my organisations', response: OrganizationListSchema },
    async ({ user }) => ({ data: await service.listOrganizations(user.id) }),
  );
  route.post(
    '/orgs',
    {
      summary: 'Create an organisation and become its owner',
      body: CreateOrganizationSchema,
      response: OrganizationSchema,
      status: 201,
    },
    ({ user, body }) => service.createOrganization(user.id, body),
  );
  // The token is in the body and not in the address, so it is in no log
  route.post(
    '/invitations/preview',
    {
      summary: 'See what an invitation is for',
      body: InvitationTokenSchema,
      response: InvitationPreviewSchema,
    },
    ({ user, body }) => previewInvitation(auth, user, body.token),
  );
  route.post(
    '/invitations/accept',
    {
      summary: 'Join with an invitation',
      body: InvitationTokenSchema,
      response: OrganizationSchema,
    },
    ({ user, body }) => acceptInvitation(auth, user, body.token),
  );
}

export function addOwnOrganizationRoutes(route: OrgEndpoints): void {
  route.get(
    '',
    { summary: 'Read an organisation', allow: 'every member', response: OrganizationSchema },
    ({ org }) => service.getOrganization(org),
  );
}
