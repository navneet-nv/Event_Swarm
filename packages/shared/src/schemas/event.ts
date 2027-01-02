import { z } from 'zod';
import { isTimezone } from '../zoned.ts';
import { PaginatedSchema } from './api.ts';
import { PARTS } from './person.ts';

const name = (max: number) => z.string().trim().min(1, 'Give it a name').max(max);
/** A moment with its offset, so that it can never be read in the wrong time zone. */
const moment = z.iso.datetime({ offset: true });
export const IdSchema = z.string().regex(/^[0-9a-f]{24}$/, 'This is not an ID');
/** `version` is the one the change is based on. If somebody else saved first, the answer is 409. */
const version = z.number().int().min(1);

type Times = { startsAt?: string | undefined; endsAt?: string | undefined };
const endsAfterStart = ({ startsAt, endsAt }: Times) =>
  !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt);
const ORDER = { path: ['endsAt'], message: 'The end must be after the start' };

export const PageQuerySchema = z.strictObject({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

// Events ------------------------------------------------------------------------------------------

export const EVENT_STATUSES = ['draft', 'published', 'archived'] as const;
const eventFields = {
  name: name(200),
  timezone: z.string().refine(isTimezone, 'This is not a time zone, such as Asia/Kolkata'),
  startsAt: moment,
  endsAt: moment,
};
/** For the public page. Plain text with empty lines between its parts. */
const about = z.string().trim().max(5000);
/** What a new event can begin with: rooms, and a first schedule of drafts. */
export const TEMPLATES = ['hackathon', 'conference', 'fest', 'workshop'] as const;
export type Template = (typeof TEMPLATES)[number];
export const CreateEventSchema = z
  .strictObject({ ...eventFields, template: z.enum(TEMPLATES).optional() })
  .refine(endsAfterStart, ORDER);
export type CreateEvent = z.infer<typeof CreateEventSchema>;
export const UpdateEventSchema = z
  .strictObject({ ...eventFields, about, status: z.enum(EVENT_STATUSES) })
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
  about: z.string(),
  status: z.enum(EVENT_STATUSES),
  /** The name in its public address, from the first time it was published. */
  slug: z.string().nullable(),
  version,
  /** Counts up with every change to the sessions. 0 before the first one. */
  scheduleVersion: z.number().int().min(0),
});
export type Event = z.infer<typeof EventSchema>;
export const EventPageSchema = PaginatedSchema(EventSchema);

/** Everything of an event except for its people, on other days. */
export const CopyEventSchema = z.strictObject({ name: name(200), firstDay: z.iso.date() });
export type CopyEvent = z.infer<typeof CopyEventSchema>;

/** What is usually left to do, in this order. */
export const CHECKS = [
  'rooms',
  'sessions',
  'places',
  'drafts',
  'about',
  'public',
  'tickets',
  'helpline',
  'doors',
] as const;
export type Check = (typeof CHECKS)[number];
export const ChecklistSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      check: z.enum(CHECKS),
      isDone: z.boolean(),
      /** How many sessions have no room, or are drafts. */
      left: z.number().int().min(0),
    }),
  ),
});
export type Checklist = z.infer<typeof ChecklistSchema>;

// Rooms -------------------------------------------------------------------------------------------

const capacity = z.number().int().min(1).max(1_000_000).nullable();
export const CreateRoomSchema = z.strictObject({
  name: name(200),
  capacity: capacity.default(null),
});
export type CreateRoom = z.infer<typeof CreateRoomSchema>;
export const UpdateRoomSchema = z.strictObject({ name: name(200), capacity }).partial();
export type UpdateRoom = z.infer<typeof UpdateRoomSchema>;
export const RoomSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  capacity: z.number().nullable(),
});
export type Room = z.infer<typeof RoomSchema>;
export const RoomListSchema = z.strictObject({ data: z.array(RoomSchema) });

// Sessions ----------------------------------------------------------------------------------------

export const SESSION_STATUSES = ['draft', 'published', 'cancelled'] as const;
const part = z.enum(PARTS);
const people = z
  .array(z.strictObject({ personId: IdSchema, part }))
  .max(50)
  .refine(
    (list) => new Set(list.map(({ personId }) => personId)).size === list.length,
    'Each person can be in a session once',
  );
const sessionFields = {
  title: name(300),
  roomId: IdSchema.nullable(),
  startsAt: moment,
  endsAt: moment,
  status: z.enum(SESSION_STATUSES),
  people,
  audience: z.string().trim().max(200),
};
export const CreateSessionSchema = z
  .strictObject({
    ...sessionFields,
    roomId: sessionFields.roomId.default(null),
    status: sessionFields.status.default('draft'),
    people: people.default([]),
    audience: sessionFields.audience.default(''),
  })
  .refine(endsAfterStart, ORDER);
export type CreateSession = z.infer<typeof CreateSessionSchema>;
export const UpdateSessionSchema = z
  .strictObject(sessionFields)
  .partial()
  .extend({ version })
  .refine(endsAfterStart, ORDER);
export type UpdateSession = z.infer<typeof UpdateSessionSchema>;
/** The same as a part of something bigger, which has a version of its own. */
export const SessionChangesSchema = z
  .strictObject(sessionFields)
  .partial()
  .refine((fields) => Object.keys(fields).length > 0, 'Nothing would change')
  .refine(endsAfterStart, ORDER);
export type SessionChanges = z.infer<typeof SessionChangesSchema>;

const sessionContent = {
  title: z.string(),
  roomId: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(SESSION_STATUSES),
  people: z.array(z.strictObject({ personId: z.string(), name: z.string(), part })),
  audience: z.string(),
};
export const SessionContentSchema = z.strictObject(sessionContent);
export type SessionContent = z.infer<typeof SessionContentSchema>;
export const SessionSchema = z.strictObject({ id: z.string(), version, ...sessionContent });
export type Session = z.infer<typeof SessionSchema>;
export const SessionPageSchema = PaginatedSchema(SessionSchema);

// Versions of the schedule ------------------------------------------------------------------------

export const ScheduleVersionSchema = z.strictObject({
  number: z.number().int(),
  at: z.iso.datetime(),
  /** Who made it. */
  by: z.string(),
  /** In words, one line for each session. */
  summary: z.array(z.string()),
  restoredFrom: z.number().int().nullable(),
});
export type ScheduleVersion = z.infer<typeof ScheduleVersionSchema>;
export const ScheduleVersionPageSchema = PaginatedSchema(ScheduleVersionSchema);

const content = SessionContentSchema.nullable();
/** What is different now from how it was. `then` is null for a session that did not exist yet. */
export const ScheduleDiffSchema = z.strictObject({
  data: z.array(z.strictObject({ sessionId: z.string(), then: content, now: content })),
});
export type ScheduleDiff = z.infer<typeof ScheduleDiffSchema>;
export const RestoreScheduleSchema = z.strictObject({
  /** The version on the screen of the person who restores. */
  scheduleVersion: z.number().int().min(0),
});

/** All drafts of an event, as somebody saw them in this version of the schedule. */
export const PublishDraftsSchema = RestoreScheduleSchema;
export const PublishedDraftsSchema = z.strictObject({ published: z.number().int().min(0) });

// Ways out of a delay ----------------------------------------------------------------------------

/** What a way is best at. */
export const WAY_AIMS = ['fewest', 'shortest', 'same_rooms'] as const;
export const FindWaysSchema = z.strictObject({
  sessionId: IdSchema,
  /** When it can begin. */
  startsAt: moment,
  /** Where. Leave it out for the room it has. */
  roomId: IdSchema.nullable().optional(),
  /** Sessions that must not move, such as lunch. */
  keep: z.array(IdSchema).max(100).default([]),
});
export type FindWays = z.infer<typeof FindWaysSchema>;
const place = z.strictObject({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  roomId: z.string().nullable(),
});
export const WaySchema = z.strictObject({
  aims: z.array(z.enum(WAY_AIMS)),
  changes: z.array(
    z.strictObject({ sessionId: z.string(), title: z.string(), before: place, after: place }),
  ),
  /** Of all sessions together. */
  delayMinutes: z.number().int().min(0),
  roomChanges: z.number().int().min(0),
  /** When the day would end, if that is later than planned. */
  dayEndsAt: z.iso.datetime().nullable(),
  /** How many people with a ticket have chosen one of these sessions. */
  affected: z.number().int().min(0),
});
export type Way = z.infer<typeof WaySchema>;
export const WaysSchema = z.strictObject({
  scheduleVersion: z.number().int().min(0),
  options: z.array(WaySchema),
  /** What would have to be different, when there is no way. */
  unless: z.string().nullable(),
});
export type Ways = z.infer<typeof WaysSchema>;
