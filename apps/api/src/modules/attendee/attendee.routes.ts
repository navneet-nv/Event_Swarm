import {
  CertificateSchema,
  FeedbackNumbersSchema,
  FeedbackPageSchema,
  FeedbackQuerySchema,
  MadeCertificatesSchema,
  MakeCertificatesSchema,
  MyDataSchema,
  MyDaySchema,
  SaveFeedbackSchema,
  SaveSessionsSchema,
  TicketCodeSchema,
} from '@elswarm/shared';
import { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import type { OrgEndpoints, PublicEndpoints } from '../../lib/endpoint.ts';
import { notFound } from '../../lib/errors.ts';
import * as service from './attendee.service.ts';

const allow = 'event:edit';

export function addAttendeeRoutes(route: OrgEndpoints): void {
  route.post(
    '/events/:eventId/certificates',
    {
      summary: 'Make certificates for everybody who came in',
      allow,
      body: MakeCertificatesSchema,
      response: MadeCertificatesSchema,
    },
    ({ org, params, body }) => service.makeCertificates(org, params.eventId, body.text),
  );
  route.get(
    '/events/:eventId/feedback',
    {
      summary: 'Read what visitors say about the event, without names',
      allow,
      query: FeedbackQuerySchema,
      response: FeedbackPageSchema,
    },
    ({ org, params, query }) => service.listFeedback(org, params.eventId, query),
  );
  route.get(
    '/events/:eventId/feedback-numbers',
    {
      summary: 'See the stars and how many certificates there are',
      allow,
      response: FeedbackNumbersSchema,
    },
    ({ org, params }) => service.readFeedbackNumbers(org, params.eventId),
  );
}

export function addPublicAttendeeRoutes(route: PublicEndpoints, apiOrigin: string): void {
  const ticket = '/tickets/:code';
  route.get(`${ticket}/day`, { summary: 'Read my schedule', response: MyDaySchema }, ({ params }) =>
    service.readMyDay(params.code, apiOrigin),
  );
  route.post(
    `${ticket}/saved`,
    { summary: 'Choose the sessions that I want to see', body: SaveSessionsSchema },
    ({ params, body }) => service.saveSessions(params.code, body.sessionIds),
  );
  route.post(
    `${ticket}/feedback`,
    { summary: 'Say how the event was', body: SaveFeedbackSchema },
    ({ params, body }) => service.saveFeedback(params.code, body),
  );
  route.get(
    `${ticket}/data`,
    { summary: 'Read everything that is kept about me', response: MyDataSchema },
    ({ params }) => service.readMyData(params.code),
  );
  route.post(`${ticket}/erase`, { summary: 'Delete everything about me' }, ({ params }) =>
    service.eraseMyData(params.code),
  );
  route.get(
    '/certificates/:certificate',
    { summary: 'See whether a certificate is real', response: CertificateSchema },
    ({ params }) => service.readCertificate(params.certificate),
  );
}

/** For calendar programs, which want a file of their own kind. The code in the address is the permission. */
export function createCalendarRouter({
  rateLimiter,
}: Pick<AppDependencies, 'rateLimiter'>): Router {
  const router = Router();
  router.get('/calendar/:file', rateLimiter.limitPerIp(600, 600_000), async (req, res) => {
    const code = TicketCodeSchema.safeParse(String(req.params['file']).replace(/\.ics$/, ''));
    if (!code.success) throw notFound('There is no such ticket.');
    res.type('text/calendar').send(await service.readCalendar(code.data));
  });
  return router;
}
