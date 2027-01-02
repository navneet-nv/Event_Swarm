import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { IdSchema, PageQuerySchema } from './event.ts';

/** More people than this need a second person who approves, which does not exist yet. */
export const MAX_RECIPIENTS = 500;

/** What can stand in a message and is different for each person or event. */
export const PLACEHOLDERS = ['name', 'event', 'link'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
const MARK = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Everything in double braces that is not one of ours. It would be sent as it is. */
export const unknownPlaceholders = (text: string): string[] =>
  [...text.matchAll(MARK)]
    .map(([, name]) => name ?? '')
    .filter((name) => !(PLACEHOLDERS as readonly string[]).includes(name));

export const fillPlaceholders = (text: string, values: Record<Placeholder, string>): string =>
  text.replace(MARK, (all, name: string) => values[name as Placeholder] ?? all);

const onlyKnown = (text: string) => unknownPlaceholders(text).length === 0;
const UNKNOWN = `Only ${PLACEHOLDERS.map((name) => `{{${name}}}`).join(', ')} can be filled in`;
/** One line: with a break in it, somebody could add headers of their own to an email. */
const subject = z
  .string()
  .trim()
  .min(1, 'Write a subject')
  .max(200)
  .regex(/^\P{Cc}*$/u, 'A subject is one line')
  .refine(onlyKnown, UNKNOWN);
const text = z.string().trim().min(1, 'Write a text').max(5000).refine(onlyKnown, UNKNOWN);

export const SendCampaignSchema = z.strictObject({
  kind: z.literal('message.send_campaign'),
  subject,
  text,
  /** Exactly these people. Whoever is added to a session later does not get it. */
  personIds: z
    .array(IdSchema)
    .min(1, 'Nobody would get this message')
    .max(MAX_RECIPIENTS)
    .refine((list) => new Set(list).size === list.length, 'Each person gets it once'),
});
export type SendCampaign = z.infer<typeof SendCampaignSchema>;

const count = z.number().int().min(0);
export const SendCampaignPreviewSchema = z.strictObject({
  kind: z.literal('message.send_campaign'),
  subject: z.string(),
  text: z.string(),
  /** Who gets it. */
  recipients: count,
  /** Who cannot get it, and why. */
  withoutAddress: z.array(z.string()),
  unsubscribed: count,
  /** As it will really arrive, for up to three people, with the longest name among them. */
  examples: z.array(z.strictObject({ name: z.string(), subject: z.string(), text: z.string() })),
});

export const MessageStatusSchema = z.strictObject({
  /** Is an email service connected? Without one, messages can be prepared but not approved. */
  email: z.boolean(),
  /** Can people be called? Needs a phone service, a voice and a model. */
  phone: z.boolean(),
  /** Can tickets cost something? */
  payments: z.boolean(),
});
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const DELIVERY_STATUSES = [
  'pending',
  /** The service is being asked at this moment. After a crash nobody knows how that ended. */
  'attempting',
  'sent',
  /** The mailbox has taken it. */
  'delivered',
  'failed',
  /** It may have arrived or not. It is never sent again by itself. */
  'unknown',
  'cancelled',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const CampaignSchema = z.strictObject({
  id: z.string(),
  subject: z.string(),
  status: z.enum(['sending', 'finished', 'stopped']),
  counts: z.record(z.enum(DELIVERY_STATUSES), count),
  createdAt: z.iso.datetime(),
});
export type Campaign = z.infer<typeof CampaignSchema>;
export const CampaignPageSchema = PaginatedSchema(CampaignSchema);

export const DeliverySchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  status: z.enum(DELIVERY_STATUSES),
  problem: z.string().nullable(),
  at: z.iso.datetime().nullable(),
});
export type Delivery = z.infer<typeof DeliverySchema>;
export const DeliveryPageSchema = PaginatedSchema(DeliverySchema);
export const DeliveryQuerySchema = PageQuerySchema.extend({
  status: z.enum(DELIVERY_STATUSES).optional(),
});
export type DeliveryQuery = z.infer<typeof DeliveryQuerySchema>;
