import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { IdSchema, PageQuerySchema } from './event.ts';
import { EmailSchema } from './member.ts';
import { PaiseSchema, PriceSchema } from './payment.ts';
import { PeopleQuerySchema } from './people.ts';

const count = z.number().int().min(0);
const version = z.number().int().min(1);
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^\P{Cc}*$/u, 'This is one line');

// Kinds of tickets -------------------------------------------------------------------------------

const typeFields = {
  name: line(100).min(1, 'Give it a name'),
  description: z.string().trim().max(500),
  /** null for as many as want to come. */
  limit: z.number().int().min(1).max(100_000).nullable(),
  isOpen: z.boolean(),
  /** Nobody can take one after this moment. */
  closesAt: z.iso.datetime({ offset: true }).nullable(),
  /** 0 is free. Who has registered already keeps the price of that moment. */
  pricePaise: PriceSchema,
};
export const CreateTicketTypeSchema = z.strictObject({
  ...typeFields,
  description: typeFields.description.default(''),
  limit: typeFields.limit.default(null),
  isOpen: typeFields.isOpen.default(true),
  closesAt: typeFields.closesAt.default(null),
  pricePaise: typeFields.pricePaise.default(0),
});
export type CreateTicketType = z.infer<typeof CreateTicketTypeSchema>;
export const UpdateTicketTypeSchema = z.strictObject(typeFields).partial().extend({ version });
export type UpdateTicketType = z.infer<typeof UpdateTicketTypeSchema>;

export const TicketTypeSchema = z.strictObject({
  ...typeFields,
  id: z.string(),
  closesAt: z.iso.datetime().nullable(),
  /** Places that are given away, and places that are held for somebody who has to confirm. */
  taken: count,
  waiting: count,
  version,
});
export type TicketType = z.infer<typeof TicketTypeSchema>;
export const TicketTypeListSchema = z.strictObject({ data: z.array(TicketTypeSchema) });

// The form ---------------------------------------------------------------------------------------

export const QUESTION_KINDS = ['text', 'choice', 'yes_no'] as const;
const questionFields = {
  id: z.string().regex(/^[a-z0-9]{4,20}$/),
  label: line(200).min(1, 'Write a question'),
  kind: z.enum(QUESTION_KINDS),
  /** For "choice". */
  options: z.array(line(100).min(1)).max(20),
  isRequired: z.boolean(),
};
export const QuestionSchema = z
  .strictObject(questionFields)
  .refine(({ kind, options }) => kind !== 'choice' || new Set(options).size >= 2, {
    path: ['options'],
    message: 'Give at least two different answers to choose from',
  });
export type Question = z.infer<typeof QuestionSchema>;

const questions = z
  .array(QuestionSchema)
  .max(15)
  .refine((list) => new Set(list.map(({ id }) => id)).size === list.length, 'Use each ID once');
export const RegistrationFormSchema = z.strictObject({ questions });
export type RegistrationForm = z.infer<typeof RegistrationFormSchema>;

/** What is wrong with the answers to a form, by the ID of the question. */
export function checkAnswers(
  list: readonly Question[],
  answers: Record<string, string>,
): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const { id, kind, options, isRequired } of list) {
    const answer = answers[id]?.trim() ?? '';
    if (!answer) {
      if (isRequired) problems[id] = 'Please answer this';
      continue;
    }
    const allowed = kind === 'choice' ? options : kind === 'yes_no' ? ['yes', 'no'] : null;
    if (allowed && !allowed.includes(answer)) problems[id] = 'Choose one of the answers';
  }
  return problems;
}

// Registering ------------------------------------------------------------------------------------

/** What somebody agrees to. The wording is saved with the answer. Not ticked by itself. */
export const NEWS_CONSENT = 'Tell me about other events of this organisation by email.';

export const RegisterSchema = z.strictObject({
  ticketTypeId: IdSchema,
  name: line(200).min(1, 'Write your name'),
  email: EmailSchema,
  answers: z.record(z.string().max(20), z.string().trim().max(1000)).default({}),
  wantsNews: z.boolean().default(false),
  /** When nothing is free: get a place as soon as somebody gives one back. */
  canWait: z.boolean().default(false),
});
export type Register = z.infer<typeof RegisterSchema>;

export const REGISTRATION_STATUSES = [
  /** The place is held until the address is confirmed, or for too long. */
  'unconfirmed',
  /** The place is held until the money is there, or for too long. */
  'unpaid',
  'confirmed',
  'waiting',
  'cancelled',
  'expired',
] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

/** The name of a ticket in its address and in its QR code. Nobody can guess one. */
export const TicketCodeSchema = z.string().regex(/^[\w-]{22}$/);

export const RegisteredSchema = z.strictObject({
  /** `check_email` says the same to everybody, also to somebody who has a ticket already. */
  status: z.enum(['check_email', 'pay', 'confirmed', 'waiting']),
  code: TicketCodeSchema.nullable(),
});
export type Registered = z.infer<typeof RegisteredSchema>;

export const PublicRegistrationSchema = z.strictObject({
  ticketTypes: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      description: z.string(),
      pricePaise: PaiseSchema,
      state: z.enum(['free', 'full', 'closed']),
    }),
  ),
  questions: z.array(QuestionSchema),
  /** Can somebody wait for a place? Needs a way to tell them. */
  canWait: z.boolean(),
});
export type PublicRegistration = z.infer<typeof PublicRegistrationSchema>;

/** What the holder of a ticket sees. Whoever has the address has the ticket. */
export const TicketSchema = z.strictObject({
  code: TicketCodeSchema,
  name: z.string(),
  ticketType: z.string(),
  status: z.enum(REGISTRATION_STATUSES),
  heldUntil: z.iso.datetime().nullable(),
  pricePaise: PaiseSchema,
  checkedInAt: z.iso.datetime().nullable(),
  event: z.strictObject({
    name: z.string(),
    slug: z.string().nullable(),
    timezone: z.string(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
  }),
});
export type Ticket = z.infer<typeof TicketSchema>;

// For the organisers -----------------------------------------------------------------------------

export const AddRegistrationSchema = z.strictObject({
  ticketTypeId: IdSchema,
  name: RegisterSchema.shape.name,
  /** null for somebody who stands at the door and has none. */
  email: EmailSchema.nullable().default(null),
});
export type AddRegistration = z.infer<typeof AddRegistrationSchema>;

export const RegistrationSchema = z.strictObject({
  id: z.string(),
  code: TicketCodeSchema,
  name: z.string(),
  email: z.string().nullable(),
  ticketType: z.string(),
  status: z.enum(REGISTRATION_STATUSES),
  answers: z.array(z.strictObject({ question: z.string(), answer: z.string() })),
  wantsNews: z.boolean(),
  paidPaise: PaiseSchema,
  /** Given back, or on its way back. */
  refundedPaise: PaiseSchema,
  /** What happened to the email with the ticket. null when none was sent. */
  mail: z.enum(['sent', 'failed']).nullable(),
  /** For messages. null until the place is certain. */
  personId: z.string().nullable(),
  checkedInAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Registration = z.infer<typeof RegistrationSchema>;
export const RegistrationPageSchema = PaginatedSchema(RegistrationSchema);
export const RegistrationQuerySchema = PageQuerySchema.extend({
  q: PeopleQuerySchema.shape.q,
  status: z.enum(REGISTRATION_STATUSES).optional(),
});
export type RegistrationQuery = z.infer<typeof RegistrationQuerySchema>;
