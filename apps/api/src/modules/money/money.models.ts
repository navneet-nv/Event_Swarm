import {
  EXPENSE_STATUSES,
  SPONSOR_STAGES,
  type ExpenseStatus,
  type SponsorPromise,
  type SponsorStage,
} from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
const paise = {
  type: Number,
  required: true,
  min: 0,
  validate: { validator: Number.isInteger, message: 'Money is a whole number of paise' },
};
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

/** One part of the budget, such as food. What was spent is counted, and never written down here. */
export type BudgetLineDoc = Tenant & {
  name: string;
  plannedPaise: number;
  version: number;
  touched?: Types.ObjectId;
};
const lineSchema = new Schema<BudgetLineDoc>({
  eventId: reference('Event'),
  name: { type: String, required: true },
  plannedPaise: paise,
  version: { type: Number, default: 1 },
  // Written before every decision, so that two of them cannot both take the last money. See lockLine.
  touched: Schema.Types.ObjectId,
});
lineSchema.plugin(tenantGuard);
lineSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
export const BudgetLineModel = model<BudgetLineDoc>('BudgetLine', lineSchema, 'budget_lines');

export type ExpenseDoc = Tenant & {
  title: string;
  vendor: string;
  lineId: Types.ObjectId;
  amountPaise: number;
  status: ExpenseStatus;
  receiptId: Types.ObjectId | null;
  requestedBy: Types.ObjectId;
  decidedBy: Types.ObjectId | null;
  /** Why it is right although it is more than what was left, or why not. */
  reason: string;
  paidOn: string | null;
  version: number;
  createdAt: Date;
};
const expenseSchema = new Schema<ExpenseDoc>(
  {
    eventId: reference('Event'),
    title: { type: String, required: true, immutable: true },
    vendor: { type: String, default: '', immutable: true },
    lineId: reference('BudgetLine'),
    // What was approved is what was asked for. Another amount is another request.
    amountPaise: { ...paise, min: 1, immutable: true },
    status: { type: String, enum: EXPENSE_STATUSES, default: 'requested' },
    receiptId: { type: Schema.Types.ObjectId, ref: 'File', default: null },
    requestedBy: reference('User'),
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, default: '' },
    paidOn: { type: String, default: null },
    version: { type: Number, default: 1 },
  },
  { timestamps: { updatedAt: false } },
);
expenseSchema.plugin(tenantGuard);
expenseSchema.index({ organizationId: 1, eventId: 1, createdAt: -1 });
expenseSchema.index({ organizationId: 1, lineId: 1, status: 1 });
export const ExpenseModel = model<ExpenseDoc>('Expense', expenseSchema, 'expenses');

export type SponsorDoc = Tenant & {
  name: string;
  stage: SponsorStage;
  amountPaise: number;
  contact: string;
  note: string;
  promises: SponsorPromise[];
  /** Of the key in the address of their own page. */
  keyHash: string | null;
  version: number;
};
const sponsorSchema = new Schema<SponsorDoc>({
  eventId: reference('Event'),
  name: { type: String, required: true },
  stage: { type: String, enum: SPONSOR_STAGES, required: true },
  amountPaise: paise,
  contact: { type: String, default: '' },
  note: { type: String, default: '' },
  promises: { type: [Schema.Types.Mixed], default: [] } as never,
  keyHash: { type: String, default: null },
  version: { type: Number, default: 1 },
});
sponsorSchema.plugin(tenantGuard);
sponsorSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
sponsorSchema.index(
  { keyHash: 1 },
  { unique: true, partialFilterExpression: { keyHash: { $type: 'string' } } },
);
export const SponsorModel = model<SponsorDoc>('Sponsor', sponsorSchema, 'sponsors');
