import express, { Router } from 'express';
import { Types } from 'mongoose';
import type { AppDependencies } from '../../app.ts';
import { forbidden, notFound } from '../../lib/errors.ts';
import { connectTwiml, sayTwiml } from '../../phone/twilio.ts';
import { findEvent } from '../events/event.repo.ts';
import { findHelpline } from '../helpline/helpline.repo.ts';
import { callerLine, readCallLink, readIncoming } from './call-links.ts';
import * as calls from './call.repo.ts';

/** For the phone service. The address itself is the permission, and is good for one call. */
export function createPhoneRouter({ env, phone, voice }: AppDependencies): Router {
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
  // Some services ask with GET and some with POST. Nothing of what they send is read or kept, and the
  // number of the caller is in there.
  router.all('/phone/incoming/:token', async (req, res) => {
    const scope = readIncoming(env.LINK_SECRET, req.params.token ?? '');
    if (!scope) throw forbidden('This link is not valid any more.');
    const helpline = voice.isConnected ? await findHelpline(scope) : null;
    const event = helpline && (await findEvent(scope.organizationId, scope.eventId));
    const isThere = helpline?.isOn && helpline.hasVoice && event?.status === 'published';
    const caller = { ...scope, visitId: new Types.ObjectId().toString() };
    res
      .type('text/xml')
      .send(
        isThere
          ? connectTwiml(callerLine(env, caller))
          : sayTwiml(
              'This helpline is closed at the moment. Please look at the page of the event.',
            ),
      );
  });
  return router;
}
