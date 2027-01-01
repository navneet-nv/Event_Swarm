import {
  CreateEventSchema,
  CreateRoomSchema,
  CreateSessionSchema,
  PageQuerySchema,
  UpdateEventSchema,
  UpdateSessionSchema,
} from '@elswarm/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { Idempotency } from '../../middleware/idempotency.ts';
import { currentOrg, requirePermission } from '../../middleware/require-org.ts';
import { validate, validated } from '../../middleware/validate.ts';
import * as service from './event.service.ts';

// A wrong ID is a 404 like any other missing thing, so these patterns only keep the route typed
const EventParams = z.object({ orgId: z.string(), eventId: z.string().regex(/^[0-9a-f]{24}$/) });
const SessionParams = EventParams.extend({ sessionId: z.string().regex(/^[0-9a-f]{24}$/) });

const schemas = {
  list: { query: PageQuerySchema },
  create: { body: CreateEventSchema },
  one: { params: EventParams },
  update: { params: EventParams, body: UpdateEventSchema },
  createRoom: { params: EventParams, body: CreateRoomSchema },
  listSessions: { params: EventParams, query: PageQuerySchema },
  createSession: { params: EventParams, body: CreateSessionSchema },
  updateSession: { params: SessionParams, body: UpdateSessionSchema },
};

/** Everything below /orgs/:orgId. requireOrg has already checked the membership. */
export function createEventRouter({ idempotency }: { idempotency: Idempotency }): Router {
  const router = Router({ mergeParams: true });
  const view = requirePermission('event:view');
  const edit = requirePermission('event:edit');

  router.get('/events', view, validate(schemas.list), async (req, res) => {
    res.json(await service.listEvents(currentOrg(req), validated(req, schemas.list).query));
  });
  router.post(
    '/events',
    edit,
    validate(schemas.create),
    idempotency('create-event'),
    async (req, res) => {
      const { body } = validated(req, schemas.create);
      res.status(201).json(await service.createEvent(currentOrg(req), body));
    },
  );
  router.get('/events/:eventId', view, validate(schemas.one), async (req, res) => {
    const { params } = validated(req, schemas.one);
    res.json(await service.getEvent(currentOrg(req), params.eventId));
  });
  router.patch('/events/:eventId', edit, validate(schemas.update), async (req, res) => {
    const { params, body } = validated(req, schemas.update);
    res.json(await service.updateEvent(currentOrg(req), params.eventId, body));
  });

  router.get('/events/:eventId/rooms', view, validate(schemas.one), async (req, res) => {
    const { params } = validated(req, schemas.one);
    res.json({ data: await service.listRooms(currentOrg(req), params.eventId) });
  });
  router.post(
    '/events/:eventId/rooms',
    edit,
    validate(schemas.createRoom),
    idempotency('create-room'),
    async (req, res) => {
      const { params, body } = validated(req, schemas.createRoom);
      res.status(201).json(await service.createRoom(currentOrg(req), params.eventId, body));
    },
  );

  router.get(
    '/events/:eventId/sessions',
    view,
    validate(schemas.listSessions),
    async (req, res) => {
      const { params, query } = validated(req, schemas.listSessions);
      res.json(await service.listSessions(currentOrg(req), params.eventId, query));
    },
  );
  router.post(
    '/events/:eventId/sessions',
    edit,
    validate(schemas.createSession),
    idempotency('create-session'),
    async (req, res) => {
      const { params, body } = validated(req, schemas.createSession);
      res.status(201).json(await service.createSession(currentOrg(req), params.eventId, body));
    },
  );
  router.patch(
    '/events/:eventId/sessions/:sessionId',
    edit,
    validate(schemas.updateSession),
    async (req, res) => {
      const { params, body } = validated(req, schemas.updateSession);
      const { eventId, sessionId } = params;
      res.json(await service.updateSession(currentOrg(req), eventId, sessionId, body));
    },
  );
  return router;
}
