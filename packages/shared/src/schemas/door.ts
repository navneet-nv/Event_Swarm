import { z } from 'zod';
import { IdSchema } from './event.ts';
import { REGISTRATION_STATUSES, TicketCodeSchema } from './ticket.ts';

/** How long a phone can be used at a door before it needs a new link. */
export const DOOR_HOURS = 48;
export const MAX_DOORS = 50;
/** Scans in one request, after a phone was without internet. */
export const MAX_SCANS = 50;

const count = z.number().int().min(0);

// For the people who plan the door -----------------------------------------------------------------

export const CreateDoorSchema = z.strictObject({
  name: z.string().trim().min(1, 'Give it a name').max(60),
});
export type CreateDoor = z.infer<typeof CreateDoorSchema>;
export const DoorSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  expiresAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime().nullable(),
  /** How many came in here. */
  letIn: count,
});
export type Door = z.infer<typeof DoorSchema>;
export const DoorListSchema = z.strictObject({ data: z.array(DoorSchema) });
/** The key is in the link for the phone, and is shown only now. */
export const CreatedDoorSchema = z.strictObject({ ...DoorSchema.shape, key: z.string() });
export type CreatedDoor = z.infer<typeof CreatedDoorSchema>;

export const CheckInsSchema = z.strictObject({
  /** People with a ticket, and how many of them are here. */
  expected: count,
  here: count,
  byTicket: z.array(z.strictObject({ name: z.string(), expected: count, here: count })),
  /** Let in twice with one ticket, because two phones were without internet. */
  doubles: z.array(
    z.strictObject({
      name: z.string(),
      at: z.iso.datetime(),
      door: z.string(),
      firstAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type CheckIns = z.infer<typeof CheckInsSchema>;

// For the phone at the door ------------------------------------------------------------------------

/** What a phone keeps of a guest. No address, and only a hash of the code. */
export const GuestSchema = z.strictObject({
  id: z.string(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  name: z.string(),
  ticket: z.string(),
  status: z.enum(REGISTRATION_STATUSES),
  checkedInAt: z.iso.datetime().nullable(),
});
export type Guest = z.infer<typeof GuestSchema>;

export const DoorQuerySchema = z.strictObject({
  /** Only guests who have changed since then. Everybody when it is left out. */
  since: z.iso.datetime().optional(),
});
export const DoorStateSchema = z.strictObject({
  door: z.string(),
  event: z.strictObject({ id: z.string(), name: z.string(), timezone: z.string() }),
  expiresAt: z.iso.datetime(),
  guests: z.array(GuestSchema),
  /** For the next `since`. */
  at: z.iso.datetime(),
});
export type DoorState = z.infer<typeof DoorStateSchema>;

export const SCAN_RESULTS = [
  'ok',
  'again',
  'unconfirmed',
  'unpaid',
  'not_valid',
  'unknown',
] as const;
export type ScanResult = (typeof SCAN_RESULTS)[number];

export const ScanSchema = z
  .strictObject({
    /** Made by the phone, so that sending the same scan twice counts once. */
    id: z.uuid(),
    /** One of both: somebody from the list, or a code that is not in the list yet. */
    guestId: IdSchema.nullable(),
    code: TicketCodeSchema.nullable(),
    at: z.iso.datetime(),
    /** Whether the person at the door was told to let them in. */
    wasLetIn: z.boolean(),
  })
  .refine(({ guestId, code }) => (guestId === null) !== (code === null), 'Name a guest or a code');
export type Scan = z.infer<typeof ScanSchema>;
export const SendScansSchema = z.strictObject({
  scans: z.array(ScanSchema).min(1).max(MAX_SCANS),
});

export const ScannedSchema = z.strictObject({
  id: z.string(),
  result: z.enum(SCAN_RESULTS),
  /** null for a code that nobody has. */
  guest: GuestSchema.nullable(),
});
export type Scanned = z.infer<typeof ScannedSchema>;
export const ScannedListSchema = z.strictObject({ results: z.array(ScannedSchema) });
