import { z } from 'zod';
import { IdSchema } from './event.ts';
import { PaiseSchema } from './payment.ts';

// Money is a whole number of paise. Every sum is made by code, and never by a model.

const count = z.number().int().min(0);
const signed = z.number().int();
const text = (max: number) => z.string().trim().max(max);
const needed = (max: number, message: string) => text(max).min(1, message);
const version = z.number().int().min(1);
const amount = PaiseSchema.min(1, 'More than nothing');
const day = z.iso.date();

// The plan ---------------------------------------------------------------------------------------

export const CreateBudgetLineSchema = z.strictObject({
  name: needed(80, 'Give it a name'),
  plannedPaise: PaiseSchema,
});
export type CreateBudgetLine = z.infer<typeof CreateBudgetLineSchema>;
export const UpdateBudgetLineSchema = CreateBudgetLineSchema.partial().extend({ version });
export type UpdateBudgetLine = z.infer<typeof UpdateBudgetLineSchema>;

export const BudgetLineSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  version,
  plannedPaise: count,
  /** Somebody asks for it, and nobody has decided. It is not taken off yet. */
  requestedPaise: count,
  /** Decided, and not paid yet. */
  approvedPaise: count,
  paidPaise: count,
  /** What can still be given out. Below zero when more was approved with a reason. */
  leftPaise: signed,
});
export type BudgetLine = z.infer<typeof BudgetLineSchema>;

// What is bought ---------------------------------------------------------------------------------

export const EXPENSE_STATUSES = ['requested', 'approved', 'paid', 'declined'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
const expense = {
  title: needed(200, 'Say what it is'),
  vendor: text(200),
  lineId: IdSchema,
  amountPaise: amount,
  /** A photo or a PDF. */
  receiptId: IdSchema.nullable(),
};
export const CreateExpenseSchema = z.strictObject({
  ...expense,
  vendor: expense.vendor.default(''),
  receiptId: expense.receiptId.default(null),
});
export type CreateExpense = z.infer<typeof CreateExpenseSchema>;
export const DecideExpenseSchema = z.strictObject({
  version,
  decision: z.enum(['approved', 'declined']),
  /** Needed when it is more than what is left. */
  reason: text(500).default(''),
});
export type DecideExpense = z.infer<typeof DecideExpenseSchema>;
export const PayExpenseSchema = z.strictObject({ version, paidOn: day });
export const AddReceiptSchema = z.strictObject({ version, receiptId: IdSchema });

export const ExpenseSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  vendor: z.string(),
  lineId: z.string(),
  amountPaise: count,
  status: z.enum(EXPENSE_STATUSES),
  receiptId: z.string().nullable(),
  requestedBy: z.string(),
  decidedBy: z.string().nullable(),
  reason: z.string(),
  paidOn: z.string().nullable(),
  createdAt: z.iso.datetime(),
  version,
});
export type Expense = z.infer<typeof ExpenseSchema>;
export const ExpenseListSchema = z.strictObject({ data: z.array(ExpenseSchema) });

/** What a model has read on a photo. Nothing is saved from it: a person looks at each field first. */
export const ReadReceiptSchema = z.strictObject({ receiptId: IdSchema });
export const ReceiptGuessSchema = z.strictObject({
  title: z.string(),
  vendor: z.string(),
  /** null when it is not certain. */
  amountPaise: count.nullable(),
});
export type ReceiptGuess = z.infer<typeof ReceiptGuessSchema>;

// Everything together ----------------------------------------------------------------------------

export const BudgetSchema = z.strictObject({
  lines: z.array(BudgetLineSchema),
  total: BudgetLineSchema.omit({ id: true, name: true, version: true }),
  income: z.strictObject({
    /** Without what was given back. */
    ticketsPaise: count,
    sponsorsPaidPaise: count,
    /** Agreed, and not there yet. */
    sponsorsOpenPaise: count,
  }),
  /** When everything that is agreed and approved comes in and goes out. */
  resultPaise: signed,
});
export type Budget = z.infer<typeof BudgetSchema>;

// Sponsors ---------------------------------------------------------------------------------------

export const SPONSOR_STAGES = [
  'idea',
  'contacted',
  'talking',
  'agreed',
  'paid',
  'declined',
] as const;
export type SponsorStage = (typeof SPONSOR_STAGES)[number];
const promise = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  text: needed(300, 'Say what was promised'),
  dueOn: day.nullable(),
  isDone: z.boolean(),
  /** A photo of the logo on the stage, for example. The sponsor sees it. */
  proofId: IdSchema.nullable(),
});
export type SponsorPromise = z.infer<typeof promise>;
const sponsor = {
  name: needed(200, 'Give it a name'),
  stage: z.enum(SPONSOR_STAGES),
  amountPaise: PaiseSchema,
  /** Who to talk to, and how. Only for the team. */
  contact: text(300),
  note: text(2000),
  promises: z
    .array(promise)
    .max(50)
    .refine((list) => new Set(list.map(({ id }) => id)).size === list.length, 'Each ID once'),
};
export const CreateSponsorSchema = z.strictObject({
  ...sponsor,
  stage: sponsor.stage.default('idea'),
  amountPaise: sponsor.amountPaise.default(0),
  contact: sponsor.contact.default(''),
  note: sponsor.note.default(''),
  promises: sponsor.promises.default([]),
});
export type CreateSponsor = z.infer<typeof CreateSponsorSchema>;
export const UpdateSponsorSchema = z.strictObject(sponsor).partial().extend({ version });
export type UpdateSponsor = z.infer<typeof UpdateSponsorSchema>;
export const SponsorSchema = z.strictObject({
  id: z.string(),
  ...sponsor,
  /** Whether they have a page of their own. */
  hasPage: z.boolean(),
  version,
});
export type Sponsor = z.infer<typeof SponsorSchema>;
export const SponsorListSchema = z.strictObject({ data: z.array(SponsorSchema) });
/** Shown once. */
export const SponsorKeySchema = z.strictObject({ key: z.string() });

/** What a sponsor sees on the page that only they have. No notes, and nobody else. */
export const SponsorPageSchema = z.strictObject({
  event: z.string(),
  slug: z.string().nullable(),
  organization: z.string(),
  name: z.string(),
  amountPaise: count,
  isPaid: z.boolean(),
  promises: z.array(
    z.strictObject({
      text: z.string(),
      dueOn: z.string().nullable(),
      isDone: z.boolean(),
      /** Behind the address of the API, for a few minutes. */
      proof: z.string().nullable(),
    }),
  ),
});
export type SponsorPage = z.infer<typeof SponsorPageSchema>;
