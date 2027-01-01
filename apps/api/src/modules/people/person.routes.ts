import {
  CreatePersonSchema,
  PeopleQuerySchema,
  PersonPageSchema,
  PersonSchema,
  UpdatePersonSchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './person.service.ts';

// Addresses and phone numbers are only for the people who plan the event
const allow = 'event:edit';

export function addPersonRoutes(route: OrgEndpoints): void {
  route.get(
    '/people',
    {
      summary: 'List and search people',
      allow,
      query: PeopleQuerySchema,
      response: PersonPageSchema,
    },
    ({ org, query }) => service.listPeople(org, query),
  );
  route.post(
    '/people',
    {
      summary: 'Add a person',
      allow,
      body: CreatePersonSchema,
      response: PersonSchema,
      status: 201,
    },
    ({ org, body }) => service.createPerson(org, body),
  );
  route.get(
    '/people/:personId',
    { summary: 'Read a person', allow, response: PersonSchema },
    ({ org, params }) => service.getPerson(org, params.personId),
  );
  route.patch(
    '/people/:personId',
    { summary: 'Change a person', allow, body: UpdatePersonSchema, response: PersonSchema },
    ({ org, params, body }) => service.updatePerson(org, params.personId, body),
  );
  route.delete('/people/:personId', { summary: 'Delete a person', allow }, ({ org, params }) =>
    service.deletePerson(org, params.personId),
  );
}
