import express, { Router } from 'express';
import type { AppDependencies } from './app.ts';
import { createRequireUser, currentUser } from './middleware/require-user.ts';
import { createOrganizationRouter } from './modules/organizations/organization.routes.ts';
import { getMe } from './modules/users/user.service.ts';

const MINUTE_MS = 60_000;

/**
 * Everything under /api/v1. requireUser comes first, so a new route cannot forget it and
 * anonymous callers cannot make us parse their request bodies.
 */
export function createApiRouter(dependencies: AppDependencies): Router {
  const { auth, rateLimiter } = dependencies;
  const router = Router();
  router.use(auth.middleware, createRequireUser(auth));
  router.use(rateLimiter.limitPerUser('all', 240, MINUTE_MS));
  router.use(rateLimiter.limitPerUser('writes', 90, MINUTE_MS));
  router.use(express.json({ limit: '100kb' }));
  router.get('/me', async (req, res) => {
    res.json(await getMe(currentUser(req).id));
  });
  router.use(createOrganizationRouter(dependencies));
  return router;
}
