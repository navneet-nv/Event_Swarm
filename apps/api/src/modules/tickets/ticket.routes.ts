import {
  AddRegistrationSchema,
  CreateTicketTypeSchema,
  RegistrationFormSchema,
  RegistrationPageSchema,
  RegistrationQuerySchema,
  RegistrationSchema,
  TicketTypeListSchema,
  TicketTypeSchema,
  UpdateTicketTypeSchema,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { notFound, unavailable } from '../../lib/errors.ts';
import * as tickets from './ticket.repo.ts';
import * as service from './ticket.service.ts';

// Names, addresses and answers are only for the people who plan the event
const allow = 'event:edit';
const types = '/events/:eventId/ticket-types';
const form = '/events/:eventId/registration-form';
const registrations = '/events/:eventId/registrations';

export function addTicketRoutes(route: OrgEndpoints, jobs: JobSender, hasEmail: boolean): void {
  route.get(
    types,
    { summary: 'List the kinds of tickets', allow, response: TicketTypeListSchema },
    async ({ org, params }) => ({ data: await service.listTypes(org, params.eventId) }),
  );
  route.post(
    types,
    {
      summary: 'Add a kind of ticket',
      allow,
      body: CreateTicketTypeSchema,
      response: TicketTypeSchema,
      status: 201,
    },
    ({ org, params, body }) => service.createType(org, params.eventId, body),
  );
  route.patch(
    `${types}/:ticketTypeId`,
    {
      summary: 'Change a kind of ticket',
      allow,
      body: UpdateTicketTypeSchema,
      response: TicketTypeSchema,
    },
    ({ org, params, body }) => service.updateType(org, params.eventId, params.ticketTypeId, body),
  );
  route.delete(
    `${types}/:ticketTypeId`,
    { summary: 'Delete a kind of ticket that nobody has', allow },
    ({ org, params }) => service.deleteType(org, params.eventId, params.ticketTypeId),
  );
  route.get(
    form,
    {
      summary: 'Read the questions for people who register',
      allow,
      response: RegistrationFormSchema,
    },
    ({ org, params }) => service.readForm(org, params.eventId),
  );
  route.patch(
    form,
    {
      summary: 'Save the questions for people who register',
      allow,
      body: RegistrationFormSchema,
      response: RegistrationFormSchema,
    },
    ({ org, params, body }) => service.saveForm(org, params.eventId, body),
  );
  route.get(
    registrations,
    {
      summary: 'List who has registered, newest first',
      allow,
      query: RegistrationQuerySchema,
      response: RegistrationPageSchema,
    },
    ({ org, params, query }) => service.listRegistrations(org, params.eventId, query),
  );
  route.post(
    registrations,
    {
      summary: 'Let somebody in, also when it is full',
      allow,
      body: AddRegistrationSchema,
      response: RegistrationSchema,
      status: 201,
    },
    ({ org, params, body }) => service.addRegistration(org, params.eventId, body),
  );
  route.post(
    '/registrations/:registrationId/cancel',
    { summary: 'Cancel a ticket and give its place back', allow },
    ({ org, params }) => service.cancelRegistration(org, params.registrationId),
  );
  route.post(
    '/registrations/:registrationId/send',
    { summary: 'Send somebody the email with their ticket again', allow },
    async ({ org, params: { registrationId } }) => {
      if (!(await tickets.find(org.id, registrationId))) throw notFound();
      if (!hasEmail) throw unavailable('No email service is connected. You can copy the link.');
      await jobs.addOrLater('ticket.send', {
        organizationId: org.id,
        registrationId,
        at: Date.now(),
        about: 'ticket',
      });
    },
  );
}
