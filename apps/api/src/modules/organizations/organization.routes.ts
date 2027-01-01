import { CreateOrganizationSchema } from '@elswarm/shared';
import { Router } from 'express';
import type { Idempotency } from '../../middleware/idempotency.ts';
import { currentOrg, requireOrg } from '../../middleware/require-org.ts';
import { currentUser } from '../../middleware/require-user.ts';
import { validate, validated } from '../../middleware/validate.ts';
import { createEventRouter } from '../events/event.routes.ts';
import * as service from './organization.service.ts';

const createSchemas = { body: CreateOrganizationSchema };

export function createOrganizationRouter(dependencies: { idempotency: Idempotency }): Router {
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

  // One door for everything inside an organisation, so a new route cannot forget the check
  const inside = Router({ mergeParams: true });
  inside.get('/', async (req, res) => {
    res.json(await service.getOrganization(currentOrg(req)));
  });
  inside.use(createEventRouter(dependencies));
  router.use('/orgs/:orgId', requireOrg, inside);
  return router;
}
