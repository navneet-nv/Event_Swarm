import { CreateOrganizationSchema, InvitationTokenSchema } from '@elswarm/shared';
import { Router } from 'express';
import type { AuthProvider } from '../../auth/auth-provider.ts';
import type { Idempotency } from '../../middleware/idempotency.ts';
import { currentOrg, requireOrg } from '../../middleware/require-org.ts';
import { currentUser } from '../../middleware/require-user.ts';
import { validate, validated } from '../../middleware/validate.ts';
import { createEventRouter } from '../events/event.routes.ts';
import { acceptInvitation, previewInvitation } from './invitation.service.ts';
import { createMemberRouter } from './member.routes.ts';
import * as service from './organization.service.ts';

const createSchemas = { body: CreateOrganizationSchema };
const tokenSchemas = { body: InvitationTokenSchema };

type Dependencies = { auth: AuthProvider; idempotency: Idempotency };

export function createOrganizationRouter(dependencies: Dependencies): Router {
  const { auth } = dependencies;
  const router = Router();
  router.get('/orgs', async (req, res) => {
    res.json({ data: await service.listOrganizations(currentUser(req).id) });
  });
  router.post(
    '/orgs',
    validate(createSchemas),
    dependencies.idempotency('create-org'),
    async (req, res) => {
      const { body } = validated(req, createSchemas);
      res.status(201).json(await service.createOrganization(currentUser(req).id, body));
    },
  );

  // For people who are not in the organisation yet. The token is in the body, so it is in no log.
  router.post('/invitations/preview', validate(tokenSchemas), async (req, res) => {
    const { token } = validated(req, tokenSchemas).body;
    res.json(await previewInvitation(auth, currentUser(req), token));
  });
  router.post('/invitations/accept', validate(tokenSchemas), async (req, res) => {
    const { token } = validated(req, tokenSchemas).body;
    res.json(await acceptInvitation(auth, currentUser(req), token));
  });

  // One door for everything inside an organisation, so a new route cannot forget the check
  const inside = Router({ mergeParams: true });
  inside.get('/', async (req, res) => {
    res.json(await service.getOrganization(currentOrg(req)));
  });
  inside.use(createMemberRouter());
  inside.use(createEventRouter(dependencies));
  router.use('/orgs/:orgId', requireOrg, inside);
  return router;
}
