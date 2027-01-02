import {
  AccessKeyListSchema,
  CreateAccessKeySchema,
  CreatedAccessKeySchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './access-key.service.ts';

const allow = 'agents:ask';
const all = '/events/:eventId/access-keys';

export function addAccessKeyRoutes(route: OrgEndpoints): void {
  route.get(
    all,
    { summary: 'List my access keys for other AI apps', allow, response: AccessKeyListSchema },
    async ({ org, params }) => ({ data: await service.listKeys(org, params.eventId) }),
  );
  route.post(
    all,
    {
      summary: 'Make an access key. It is shown only now',
      allow,
      body: CreateAccessKeySchema,
      response: CreatedAccessKeySchema,
      status: 201,
      notRepeatable: 'The answer has a secret in it, which should not be kept',
    },
    ({ org, params, body }) => service.createKey(org, params.eventId, body),
  );
  route.delete(`${all}/:keyId`, { summary: 'Take an access key back', allow }, ({ org, params }) =>
    service.deleteKey(org, params.eventId, params.keyId),
  );
}
