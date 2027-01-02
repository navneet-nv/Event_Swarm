import express, { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import { notFound } from '../../lib/errors.ts';
import { takeNews } from './payment.service.ts';

/** News from the payment service. They are believed because of their signature, and not for who sends them. */
export function createPaymentRouter({ payments, jobs, logger }: AppDependencies): Router {
  const router = Router();
  router.post(
    '/webhooks/razorpay',
    // As it came: the signature is over exactly these bytes
    express.text({ type: () => true, limit: '200kb' }),
    async (req, res) => {
      if (!payments) throw notFound();
      const news = payments.readNews(String(req.body), req.get('x-razorpay-signature'));
      // When this fails they ask again later, and it is safe to do it twice
      if (news) await takeNews(news, { provider: payments, jobs, logger });
      res.status(204).end();
    },
  );
  return router;
}
