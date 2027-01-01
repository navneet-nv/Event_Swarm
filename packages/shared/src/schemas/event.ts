import { z } from 'zod';
import { isTimezone } from '../zoned.ts';
import { PaginatedSchema } from './api.ts';

const name = (max: number) => z.string().trim().min(1, 'Give it a name').max(max);
/** A moment with its offset, so that it can never be read in the wrong time zone. */
const moment = z.iso.datetime({ offset: true });

type Times = { startsAt?: string | undefined; endsAt?: string | undefined };
const endsAfterStart = ({ startsAt, endsAt }: Times) =>
  !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt);
const ORDER = { path: ['endsAt'], message: 'The end must be after the start' };

export const EVENT_STATUSES = ['draft', 'published', 'archived'] as const;
export const SESSION_STATUSES = ['draft', 'published', 'cancelled'] as const;

const eventFields = {
  name: name(200),
  timezone: z.string().refine(isTimezone, 'This is not a time zone, such as Asia/Kolkata'),
  startsAt: moment,
  endsAt: moment,
};
export const CreateEventSchema = z.strictObject(eventFields).refine(endsAfterStart, ORDER);
export type CreateEvent = z.infer<typeof CreateEventSchema>;

/** `version` is the one the change is based on. If somebody else saved first, the answer is 409. */
const version = z.number().int().min(1);
export const UpdateEventSchema = z
  .strictObject({ ...eventFields, status: z.enum(EVENT_STATUSES) })
  .partial()
  .extend({ version })
  .refine(endsAfterStart, ORDER);
export type UpdateEvent = z.infer<typeof UpdateEventSchema>;

export const EventSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  timezone: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(EVENT_STATUSES),
  version,
});
export type Event = z.infer<typeof EventSchema>;
export const EventPageSchema = PaginatedSchema(EventSchema);

export const CreateRoomSchema = z.strictObject({
  name: name(200),
  capacity: z.number().int().min(1).max(1_000_000).nullable().default(null),
});
export type CreateRoom = z.infer<typeof CreateRoomSchema>;
export const RoomSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  capacity: z.number().nullable(),
});
export type Room = z.infer<typeof RoomSchema>;
export const RoomListSchema = z.strictObject({ data: z.array(RoomSchema) });

const id = z.string().regex(/^[0-9a-f]{24}$/, 'This is not an ID');
const sessionFields = {
  title: name(300),
  roomId: id.nullable(),
  startsAt: moment,
  endsAt: moment,
  status: z.enum(SESSION_STATUSES),
};
export const CreateSessionSchema = z
  .strictObject({
    ...sessionFields,
    roomId: sessionFields.roomId.default(null),
    status: sessionFields.status.default('draft'),
  })
  .refine(endsAfterStart, ORDER);
export type CreateSession = z.infer<typeof CreateSessionSchema>;
export const UpdateSessionSchema = z
  .strictObject(sessionFields)
  .partial()
  .extend({ version })
  .refine(endsAfterStart, ORDER);
export type UpdateSession = z.infer<typeof UpdateSessionSchema>;

export const SessionSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  roomId: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(SESSION_STATUSES),
  version,
});
export type Session = z.infer<typeof SessionSchema>;
export const SessionPageSchema = PaginatedSchema(SessionSchema);

export const PageQuerySchema = z.strictObject({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;
