import {
  ChecklistSchema,
  CopyEventSchema,
  CreateEventSchema,
  CreateRoomSchema,
  EventPageSchema,
  EventSchema,
  PageQuerySchema,
  RoomListSchema,
  RoomSchema,
  UpdateEventSchema,
  UpdateRoomSchema,
} from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { readChecklist } from './checklist.ts';
import * as service from './event.service.ts';

const view = 'event:view';
const edit = 'event:edit';

export function addEventRoutes(route: OrgEndpoints, jobs: JobSender): void {
  route.get(
    '/events',
    {
      summary: 'List events by time',
      allow: view,
      query: PageQuerySchema,
      response: EventPageSchema,
    },
    ({ org, query }) => service.listEvents(org, query),
  );
  route.post(
    '/events',
    {
      summary: 'Create an event',
      allow: edit,
      body: CreateEventSchema,
      response: EventSchema,
      status: 201,
    },
    ({ org, body }) => service.createEvent(org, body),
  );
  route.get(
    '/events/:eventId',
    { summary: 'Read an event', allow: view, response: EventSchema },
    ({ org, params }) => service.getEvent(org, params.eventId),
  );
  route.patch(
    '/events/:eventId',
    { summary: 'Change an event', allow: edit, body: UpdateEventSchema, response: EventSchema },
    ({ org, params, body }) => service.updateEvent(org, params.eventId, body),
  );
  route.delete(
    '/events/:eventId',
    { summary: 'Delete a draft event with everything in it', allow: edit },
    ({ org, params }) => service.deleteEvent(org, params.eventId),
  );
  route.post(
    '/events/:eventId/copy',
    {
      summary: 'Make a new event like this one, without its people',
      allow: edit,
      body: CopyEventSchema,
      response: EventSchema,
      status: 201,
    },
    ({ org, params, body }) => service.copyEvent(org, params.eventId, body, jobs),
  );
  route.get(
    '/events/:eventId/checklist',
    { summary: 'What is usually left to do', allow: edit, response: ChecklistSchema },
    ({ org, params }) => readChecklist(org, params.eventId),
  );

  const rooms = '/events/:eventId/rooms';
  route.get(
    rooms,
    { summary: 'List rooms', allow: view, response: RoomListSchema },
    async ({ org, params }) => ({ data: await service.listRooms(org, params.eventId) }),
  );
  route.post(
    rooms,
    {
      summary: 'Add a room',
      allow: edit,
      body: CreateRoomSchema,
      response: RoomSchema,
      status: 201,
    },
    ({ org, params, body }) => service.createRoom(org, params.eventId, body),
  );
  route.patch(
    `${rooms}/:roomId`,
    { summary: 'Change a room', allow: edit, body: UpdateRoomSchema, response: RoomSchema },
    ({ org, params, body }) => service.updateRoom(org, params.eventId, params.roomId, body),
  );
  route.delete(
    `${rooms}/:roomId`,
    { summary: 'Delete an empty room', allow: edit },
    ({ org, params }) => service.deleteRoom(org, params.eventId, params.roomId),
  );
}
