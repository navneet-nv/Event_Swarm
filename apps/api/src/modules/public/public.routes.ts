import { PublicEventSchema } from '@elswarm/shared';
import express, { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import { publicEndpoints } from '../../lib/endpoint.ts';
import { getPublicEvent } from './public.service.ts';

/** For everybody, without signing in. Nothing here may show more than a visitor should know. */
export function createPublicRouter({ idempotency }: AppDependencies): Router {
  const router = Router();
  const inside = Router();
  router.use('/public', express.json({ limit: '20kb' }), inside);
  const route = publicEndpoints({ router: inside, idempotency });
  route.get(
    '/events/:slug',
    { summary: 'Read a published event with its schedule', response: PublicEventSchema },
    ({ params }) => getPublicEvent(params.slug),
  );
  return router;
}
