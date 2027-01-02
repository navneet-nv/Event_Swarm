import {
  PayOrderSchema,
  PublicEventSchema,
  PublicRegistrationSchema,
  RegisteredSchema,
  RegisterSchema,
  RunPageSchema,
  RunQuerySchema,
  RunSchema,
  RunStreamSchema,
  StartRunSchema,
  StartVoiceSchema,
  StreamQuerySchema,
  TicketSchema,
  VisitSchema,
  VoiceTicketSchema,
} from '@elswarm/shared';
import express, { Router, type Request, type RequestHandler } from 'express';
import type { AppDependencies } from '../../app.ts';
import { publicEndpoints } from '../../lib/endpoint.ts';
import { notFound, unavailable } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import { apiOriginOf } from '../../config/env.ts';
import { addPublicAttendeeRoutes } from '../attendee/attendee.routes.ts';
import { addPublicSponsorRoutes } from '../money/money.routes.ts';
import { addPublicContestRoutes } from '../contest/contest.routes.ts';
import { addPhoneRoutes } from '../doors/door.routes.ts';
import { createEmailSender } from '../../email/index.ts';
import { openOrder } from '../payments/payment.service.ts';
import {
  checkPayment,
  confirmTicket,
  giveTicketBack,
  readPublicRegistration,
  readTicket,
  register,
} from '../tickets/register.ts';
import type { RunDoc } from '../runs/run.models.ts';
import * as runs from '../runs/run.repo.ts';
import { toRun } from '../runs/run.routes.ts';
import { getPublicEvent } from './public.service.ts';
import { requireVisitor, startVisit, type Visitor } from './visit.ts';

const MINUTE_MS = 60_000;
const event = '/events/:slug';
const all = `${event}/runs` as const;
const one = `${all}/:runId` as const;

/** Reading is cheap. Only asking is limited. */
const forPosts =
  (limit: RequestHandler): RequestHandler =>
  (req, res, next) =>
    req.method === 'POST' ? limit(req, res, next) : next();

const scopeOf = ({ org, eventId }: Visitor) => ({
  organizationId: org.id,
  eventId,
  by: org.userId,
});

/** For everybody, without signing in. Nothing here may show more than a visitor should know. */
export function createPublicRouter(dependencies: AppDependencies): Router {
  const { env, idempotency, jobs, logger, payments, rateLimiter, runner, voice } = dependencies;
  const router = Router();
  const inside = Router();
  router.use('/public', express.json({ limit: '20kb' }), inside);
  // Each of these costs money. A school with one address for everybody still gets through.
  inside.use(`${event}/visits`, forPosts(rateLimiter.limitPerIp(60, 10 * MINUTE_MS)));
  inside.use(all, forPosts(rateLimiter.limitPerIp(40, MINUTE_MS)));
  inside.use(`${event}/voice`, forPosts(rateLimiter.limitPerIp(15, MINUTE_MS)));

  // A class that registers together has one address as well, and a program gets nowhere
  inside.use(`${event}/registration`, forPosts(rateLimiter.limitPerIp(200, 10 * MINUTE_MS)));
  inside.use('/tickets', rateLimiter.limitPerIp(600, 10 * MINUTE_MS));

  const route = publicEndpoints({ router: inside, idempotency });
  const visitorOf = (slug: string, req: Request) =>
    requireVisitor(slug, req.get('x-visit'), env.LINK_SECRET);

  route.get(
    event,
    { summary: 'Read a published event with its schedule', response: PublicEventSchema },
    ({ params }) => getPublicEvent(params.slug, runner.isConnected, voice.isConnected),
  );
  route.post(
    `${event}/visits`,
    { summary: 'Get a pass for asking the helpline', response: VisitSchema, status: 201 },
    ({ params }) => startVisit(params.slug, env.LINK_SECRET),
  );

  // Registering. Needs no pass: a ticket is found again by its code.
  const using = { jobs, hasEmail: createEmailSender(env) !== null, payments, logger };
  route.get(
    `${event}/registration`,
    { summary: 'See which tickets there are', response: PublicRegistrationSchema },
    ({ params }) => readPublicRegistration(params.slug, using),
  );
  route.post(
    `${event}/registration`,
    { summary: 'Register for an event', body: RegisterSchema, response: RegisteredSchema },
    ({ params, body }) => register(params.slug, body, using),
  );
  const ticket = '/tickets/:code';
  route.get(ticket, { summary: 'Read a ticket', response: TicketSchema }, ({ params }) =>
    readTicket(params.code),
  );
  route.post(
    `${ticket}/confirm`,
    { summary: 'Confirm a place that is held', response: TicketSchema },
    ({ params }) => confirmTicket(params.code),
  );
  route.post(
    `${ticket}/pay`,
    { summary: 'Get what the payment form needs', response: PayOrderSchema },
    ({ params }) => {
      if (!payments) throw unavailable('Nothing can be paid at the moment.');
      return openOrder(params.code, payments);
    },
  );
  route.post(
    `${ticket}/check`,
    { summary: 'Ask the payment service whether a ticket was paid', response: TicketSchema },
    ({ params }) => checkPayment(params.code, using),
  );
  route.post(
    `${ticket}/cancel`,
    { summary: 'Give a ticket back', response: TicketSchema },
    ({ params }) => giveTicketBack(params.code),
  );

  addPhoneRoutes(route);
  addPublicContestRoutes(route);
  addPublicSponsorRoutes(route, env);
  addPublicAttendeeRoutes(route, apiOriginOf(env));

  // The same as for organisers, with the pass instead of a sign-in
  route.get(
    all,
    { summary: 'List what I asked the helpline', query: RunQuerySchema, response: RunPageSchema },
    async ({ params, query, req }) => {
      const scope = scopeOf(await visitorOf(params.slug, req));
      const { docs, nextCursor } = await readPage(
        query,
        (doc: RunDoc) => doc.createdAt,
        (page) => runs.list(scope, query.conversationId, page),
      );
      return { data: docs.map(toRun), nextCursor };
    },
  );
  route.post(
    all,
    { summary: 'Ask the helpline', body: StartRunSchema, response: RunSchema, status: 201 },
    async ({ params, body, req }) => {
      const { org, eventId } = await visitorOf(params.slug, req);
      const question = { ...body, channel: 'text', audience: 'visitor' } as const;
      return toRun(await runner.start(org, eventId, question));
    },
  );
  route.get(one, { summary: 'Read an answer', response: RunSchema }, async ({ params, req }) => {
    const run = await runs.find(scopeOf(await visitorOf(params.slug, req)), params.runId);
    if (!run) throw notFound();
    return toRun(run);
  });
  route.stream(
    `${one}/events`,
    {
      summary: 'Follow an answer while it is written',
      query: StreamQuerySchema,
      event: RunStreamSchema,
    },
    async function* ({ params, query, req, signal }) {
      const scope = scopeOf(await visitorOf(params.slug, req));
      yield* runner.watch(scope, params.runId, query.after, signal);
    },
  );
  route.post(`${one}/cancel`, { summary: 'Stop an answer' }, async ({ params, req }) => {
    await runner.cancel(scopeOf(await visitorOf(params.slug, req)), params.runId);
  });
  route.post(
    `${event}/voice`,
    {
      summary: 'Get an address for talking to the helpline over a WebSocket',
      body: StartVoiceSchema,
      response: VoiceTicketSchema,
    },
    async ({ params, body, req }) => {
      const { org, eventId, hasVoice } = await visitorOf(params.slug, req);
      if (!hasVoice) throw unavailable('This helpline can only be written to.');
      return voice.createTicket(org, eventId, body, { slug: params.slug });
    },
  );
  return router;
}
