import { z } from 'zod';
import { IdSchema, PageQuerySchema } from './event.ts';
import { PaginatedSchema } from './api.ts';
import { PublicSessionSchema } from './public.ts';

const count = z.number().int().min(0);

/** What somebody with a ticket has on their page. */
export const MyDaySchema = z.strictObject({
  /** The public schedule. Empty while the event is not public. */
  sessions: z.array(PublicSessionSchema),
  saved: z.array(z.string()),
  /** For a calendar on a phone or computer, which reads it again by itself. */
  calendar: z.string(),
  /** After the event has begun. */
  canGiveFeedback: z.boolean(),
  feedback: z.strictObject({ stars: count, comment: z.string() }).nullable(),
  /** The code of a certificate, when the organisers have made one. */
  certificate: z.string().nullable(),
});
export type MyDay = z.infer<typeof MyDaySchema>;
export const SaveSessionsSchema = z.strictObject({
  sessionIds: z
    .array(IdSchema)
    .max(200)
    .transform((list) => [...new Set(list)]),
});
export const SaveFeedbackSchema = z.strictObject({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000),
});
export type SaveFeedback = z.infer<typeof SaveFeedbackSchema>;

/** Everything that we keep about somebody, for themselves. */
export const MyDataSchema = z.strictObject({
  event: z.string(),
  organization: z.string(),
  registration: z.record(z.string(), z.unknown()),
  payments: z.array(z.record(z.string(), z.unknown())),
  messages: z.array(z.record(z.string(), z.unknown())),
  calls: z.array(z.record(z.string(), z.unknown())),
});
export type MyData = z.infer<typeof MyDataSchema>;

// Certificates -----------------------------------------------------------------------------------

/** Shown on paper, so without letters that look like others. */
export const CertificateCodeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{12}$/);
export const MakeCertificatesSchema = z.strictObject({
  /** For example "took part in" or "won the first prize at". */
  text: z.string().trim().min(1).max(200),
});
export const MadeCertificatesSchema = z.strictObject({
  made: count,
  /** All that there are for this event. */
  total: count,
  /** People who have a ticket and never came in. They get none. */
  absent: count,
});
export type MadeCertificates = z.infer<typeof MadeCertificatesSchema>;
export const CertificateSchema = z.strictObject({
  code: z.string(),
  name: z.string(),
  text: z.string(),
  event: z.string(),
  organization: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  timezone: z.string(),
  issuedAt: z.iso.datetime(),
});
export type Certificate = z.infer<typeof CertificateSchema>;

// Feedback, for the organisers -------------------------------------------------------------------

export const FeedbackSchema = z.strictObject({
  id: z.string(),
  stars: count,
  comment: z.string(),
  at: z.iso.datetime(),
});
export type Feedback = z.infer<typeof FeedbackSchema>;
export const FeedbackPageSchema = PaginatedSchema(FeedbackSchema);
export const FeedbackQuerySchema = PageQuerySchema;
export const FeedbackNumbersSchema = z.strictObject({
  answers: count,
  /** One number for each of one to five stars. */
  byStars: z.array(count).length(5),
  average: z.number().nullable(),
  certificates: count,
});
export type FeedbackNumbers = z.infer<typeof FeedbackNumbersSchema>;
