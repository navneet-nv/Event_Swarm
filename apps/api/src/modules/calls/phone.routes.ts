import express, { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import { forbidden, notFound } from '../../lib/errors.ts';
import { readCallLink } from './call-links.ts';
import * as calls from './call.repo.ts';

/** For the phone service. The address itself is the permission, and is good for one call. */
export function createPhoneRouter({ env, phone }: AppDependencies): Router {
  const router = Router();
  router.post(
    '/phone/status/:token',
    express.urlencoded({ extended: false, limit: '50kb' }),
    async (req, res) => {
      if (!phone) throw notFound();
      const scope = readCallLink(env.LINK_SECRET, req.params.token ?? '');
      if (!scope) throw forbidden('This link is not valid any more.');
      const news = phone.readNews(req.body);
      // A call in which somebody talked ends when its line closes, which we notice ourselves
      if (news) await calls.move(scope, ['dialing', 'ringing'], { ...news, endedAt: new Date() });
      res.status(204).end();
    },
  );
  return router;
}
