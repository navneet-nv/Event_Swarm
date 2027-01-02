import { PAYMENT_STATUSES, type PaymentStatus } from '@elswarm/shared';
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
  validate: { validator: Number.isInteger, message: 'Money is a whole number of paise' },
};
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

/** What somebody has to pay for a ticket, and what became of it. */
export type PaymentDoc = Tenant & {
  registrationId: Types.ObjectId;
  /** At the payment service. */
  orderId: string;
  amountPaise: number;
  status: PaymentStatus;
  /** The one that counts. There can be others that failed. */
  paymentId: string | null;
  paidAt: Date | null;
  /** When we last asked the service about it. */
  checkedAt: Date;
  createdAt: Date;
};
const paymentSchema = new Schema<PaymentDoc>(
  {
    eventId: reference('Event'),
    registrationId: reference('Registration'),
    orderId: { type: String, required: true, immutable: true },
    amountPaise: { ...paise, required: true, immutable: true },
    status: { type: String, enum: PAYMENT_STATUSES, default: 'open' },
    paymentId: { type: String, default: null },
    paidAt: { type: Date, default: null },
    checkedAt: { type: Date, required: true },
  },
  { timestamps: { updatedAt: false } },
);
paymentSchema.plugin(tenantGuard);
paymentSchema.index({ organizationId: 1, orderId: 1 }, { unique: true });
paymentSchema.index({ organizationId: 1, registrationId: 1 });
paymentSchema.index({ organizationId: 1, status: 1, checkedAt: 1 });
export const PaymentModel = model<PaymentDoc>('Payment', paymentSchema, 'payments');

export const REFUND_STATUSES = ['waiting', 'pending', 'processed', 'failed'] as const;
/** Money on its way back. */
export type RefundDoc = Tenant & {
  registrationId: Types.ObjectId;
  /** The payment at the service. It can be a second one that should not have been made. */
  paymentId: string;
  amountPaise: number;
  /** `waiting`: approved, and the service was not asked yet. */
  status: (typeof REFUND_STATUSES)[number];
  refundId: string | null;
  /** Why it goes back: on the word of somebody, or by itself. */
  reason: 'approved' | 'too_late' | 'paid_twice';
  problem: string | null;
  touchedAt: Date;
  createdAt: Date;
};
const refundSchema = new Schema<RefundDoc>(
  {
    eventId: reference('Event'),
    registrationId: reference('Registration'),
    paymentId: { type: String, required: true, immutable: true },
    amountPaise: { ...paise, required: true, immutable: true },
    status: { type: String, enum: REFUND_STATUSES, default: 'waiting' },
    refundId: { type: String, default: null },
    reason: { type: String, enum: ['approved', 'too_late', 'paid_twice'], required: true },
    problem: { type: String, default: null },
    touchedAt: { type: Date, required: true },
  },
  { timestamps: { updatedAt: false } },
);
refundSchema.plugin(tenantGuard);
// What goes back by itself goes back once, however often the news about a payment comes
refundSchema.index(
  { organizationId: 1, paymentId: 1 },
  { unique: true, partialFilterExpression: { reason: { $in: ['too_late', 'paid_twice'] } } },
);
refundSchema.index({ organizationId: 1, registrationId: 1 });
refundSchema.index({ organizationId: 1, status: 1, touchedAt: 1 });
export const RefundModel = model<RefundDoc>('Refund', refundSchema, 'refunds');

/** Whose order or refund it is. News from the service name no organisation, so this has no guard. */
type OwnerDoc = { _id: string; organizationId: Types.ObjectId };
const ownerSchema = new Schema<OwnerDoc>(
  {
    _id: { type: String, required: true },
    organizationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  },
  { strict: 'throw', versionKey: false },
);
export const PaymentOwnerModel = model<OwnerDoc>('PaymentOwner', ownerSchema, 'payment_owners');
