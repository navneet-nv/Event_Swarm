import {
  CheckInsSchema,
  CreatedDoorSchema,
  CreateDoorSchema,
  DoorListSchema,
  DoorQuerySchema,
  DoorStateSchema,
  ScannedListSchema,
  SendScansSchema,
} from '@elswarm/shared';
import type { OrgEndpoints, PublicEndpoints } from '../../lib/endpoint.ts';
import * as service from './door.service.ts';

const allow = 'people:check-in';
const all = '/events/:eventId/doors';

export function addDoorRoutes(route: OrgEndpoints): void {
  route.get(
    all,
    { summary: 'List the phones that let people in', allow, response: DoorListSchema },
    async ({ org, params }) => ({ data: await service.listDoors(org, params.eventId) }),
  );
  route.post(
    all,
    {
      summary: 'Let another phone check people in. Its key is shown only now',
      allow,
      body: CreateDoorSchema,
      response: CreatedDoorSchema,
      status: 201,
      notRepeatable: 'The answer has a secret in it, which should not be kept',
    },
    ({ org, params, body }) => service.createDoor(org, params.eventId, body),
  );
  route.delete(
    `${all}/:doorId`,
    { summary: 'Take the key of a phone back', allow },
    ({ org, params }) => service.closeDoor(org, params.eventId, params.doorId),
  );
  route.get(
    '/events/:eventId/check-ins',
    { summary: 'See how many people are here', allow, response: CheckInsSchema },
    ({ org, params }) => service.readCheckIns(org, params.eventId),
  );
}

/** For a phone without an account. The key in the header says which door it is. */
export function addPhoneRoutes(route: PublicEndpoints): void {
  route.get(
    '/door',
    {
      summary: 'Read the guests for a phone at the door',
      query: DoorQuerySchema,
      response: DoorStateSchema,
    },
    async ({ req, query }) =>
      service.readDoor(await service.requireDoor(req.get('x-door')), query.since),
  );
  route.post(
    '/door/scans',
    { summary: 'Send scanned tickets', body: SendScansSchema, response: ScannedListSchema },
    async ({ req, body }) => ({
      results: await service.takeScans(await service.requireDoor(req.get('x-door')), body.scans),
    }),
  );
}
