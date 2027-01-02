import { z } from 'zod';
import { PublicHelplineSchema } from './helpline.ts';
import { PARTS } from './person.ts';

/** The name of an event in its public address: /e/demo-fest-4k2m */
export const SlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(80);

/** What everybody may see of a session. No IDs of people, no drafts. */
export const PublicSessionSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  room: z.string().nullable(),
  people: z.array(z.strictObject({ name: z.string(), part: z.enum(PARTS) })),
  audience: z.string(),
  isCancelled: z.boolean(),
});
export type PublicSession = z.infer<typeof PublicSessionSchema>;

export const PublicEventSchema = z.strictObject({
  slug: z.string(),
  name: z.string(),
  about: z.string(),
  timezone: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  sessions: z.array(PublicSessionSchema),
  /** null when the organisers have not switched it on. */
  helpline: PublicHelplineSchema.nullable(),
});
export type PublicEvent = z.infer<typeof PublicEventSchema>;
