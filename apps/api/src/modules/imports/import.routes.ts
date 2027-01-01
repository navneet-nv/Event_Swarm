import {
  CheckImportSchema,
  CreateImportSchema,
  ImportRowPageSchema,
  ImportRowQuerySchema,
  ImportSchema,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './import.service.ts';

const allow = 'event:edit';
const one = '/imports/:importId';
const response = ImportSchema;

export function addImportRoutes(route: OrgEndpoints, jobs: JobSender): void {
  route.post(
    '/imports',
    {
      summary: 'Read a file for an import. Nothing is written yet',
      allow,
      body: CreateImportSchema,
      response,
      status: 201,
    },
    ({ org, body }) => service.createImport(org, body, jobs),
  );
  route.get(one, { summary: 'See how far an import is', allow, response }, ({ org, params }) =>
    service.getImport(org, params.importId),
  );
  route.get(
    `${one}/rows`,
    {
      summary: 'List the rows with what each of them would do',
      allow,
      query: ImportRowQuerySchema,
      response: ImportRowPageSchema,
    },
    ({ org, params, query }) => service.listRows(org, params.importId, query),
  );
  route.post(
    `${one}/check`,
    {
      summary: 'Say which column is which, and check every row',
      allow,
      body: CheckImportSchema,
      response,
    },
    ({ org, params, body }) => service.checkImport(org, params.importId, body, jobs),
  );
  route.post(
    `${one}/apply`,
    { summary: 'Write the new and changed rows', allow, response },
    ({ org, params }) => service.applyImport(org, params.importId, jobs),
  );
  route.post(
    `${one}/undo`,
    { summary: 'Take an import back, within 24 hours', allow, response },
    ({ org, params }) => service.undoImport(org, params.importId, jobs),
  );
}
