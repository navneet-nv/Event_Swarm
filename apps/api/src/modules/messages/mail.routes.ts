import express, { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import { EmailEventSchema, isSigned, type EmailEvent } from '../../email/webhook.ts';
import { badRequest, forbidden, notFound } from '../../lib/errors.ts';
import * as campaigns from './campaign.repo.ts';
import { readUnsubscribe } from './mail-links.ts';
import { stopIfUnwanted } from './send-campaign.ts';
import { suppress } from './suppression.ts';

/** What the service tells about one of our emails, often more than once and in any order. */
async function note({ type, data }: EmailEvent): Promise<void> {
  const { tags, bounce } = data;
  if (!tags) return;
  const { org, delivery: deliveryId } = tags;
  if (type === 'email.delivered') {
    await campaigns.noteNews(org, deliveryId, { status: 'delivered' });
    return;
  }
  const isGone = type === 'email.bounced' && bounce?.type === 'Permanent';
  if (!isGone && type !== 'email.complained') return;
  const problem = isGone ? 'This address does not exist.' : 'They marked it as unwanted.';
  const delivery = await campaigns.noteNews(org, deliveryId, { status: 'failed', problem });
  if (!delivery) return;
  // At once: another email to this address harms all the others that we send
  await suppress(org, delivery.address, isGone ? 'bounced' : 'complained');
  await stopIfUnwanted({ organizationId: org, campaignId: delivery.campaignId.toString() });
}

/** For the email service and for people who have had enough. Neither of them signs in. */
export function createMailRouter({ env }: AppDependencies): Router {
  const router = Router();
  router.post(
    '/webhooks/resend',
    express.text({ type: () => true, limit: '200kb' }),
    async (req, res) => {
      const secret = env.RESEND_WEBHOOK_SECRET;
      if (!secret) throw notFound();
      const body = String(req.body);
      const headers = {
        id: req.get('svix-id'),
        timestamp: req.get('svix-timestamp'),
        signature: req.get('svix-signature'),
      };
      if (!isSigned(secret, body, headers)) throw forbidden('The signature is not right.');
      const event = EmailEventSchema.safeParse(JSON.parse(body));
      if (!event.success) throw badRequest('This event is not as expected.');
      await note(event.data);
      res.status(204).end();
    },
  );
  // A POST, because programs that look at every link in an email would otherwise sign people off
  router.post('/unsubscribe/:token', async (req, res) => {
    const content = readUnsubscribe(env.LINK_SECRET, req.params.token);
    if (!content) throw forbidden('This link is not valid any more.');
    await suppress(content.organizationId, content.address, 'unsubscribed');
    res.status(204).end();
  });
  return router;
}
