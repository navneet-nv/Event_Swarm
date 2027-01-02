import { z } from 'zod';
import { IdSchema } from './event.ts';

// Money is always a whole number of paise. Only formatPaise makes rupees of it, for people to read.

/** Five lakh rupees. Nobody sells a ticket for more by intention. */
export const MAX_PRICE_PAISE = 50_000_000;
export const PaiseSchema = z.number().int().min(0).max(1_000_000_000_000);
/** 0 is free. The payment service takes nothing below one rupee. */
export const PriceSchema = PaiseSchema.max(MAX_PRICE_PAISE, 'This is more than ₹5,00,000').refine(
  (paise) => paise === 0 || paise >= 100,
  'At least ₹1, or 0 for a free ticket',
);

export const formatPaise = (paise: number): string =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(paise / 100);

/** What somebody typed as rupees, in paise. null when it is not an amount. */
export function parseRupees(text: string): number | null {
  const clean = text.replaceAll(/[\s,₹]/g, '');
  const [, rupees, part = ''] = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(clean) ?? [];
  // Put together as text: 19.99 * 100 is not a whole number for a computer
  return rupees === undefined ? null : Number(`${rupees}${part.padEnd(2, '0')}`);
}

/** What the payment form of the service needs. Card details never reach us. */
export const PayOrderSchema = z.strictObject({
  provider: z.literal('razorpay'),
  keyId: z.string(),
  orderId: z.string(),
  amountPaise: PaiseSchema,
  description: z.string(),
  organization: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  /** After this the place goes to somebody else. */
  until: z.iso.datetime(),
});
export type PayOrder = z.infer<typeof PayOrderSchema>;

export const PAYMENT_STATUSES = [
  'open',
  'paid',
  /** The money came too late or twice, so it goes back by itself. */
  'returning',
  /** An amount that we did not ask for. A person has to look at it. */
  'wrong_amount',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const RefundTicketSchema = z.strictObject({
  kind: z.literal('payment.refund'),
  registrationId: IdSchema,
  amountPaise: PaiseSchema.min(100, 'At least ₹1'),
  /** The ticket is not valid any more, and its place is free. */
  cancelTicket: z.boolean(),
});
export type RefundTicket = z.infer<typeof RefundTicketSchema>;
export const RefundTicketPreviewSchema = z.strictObject({
  kind: z.literal('payment.refund'),
  name: z.string(),
  ticket: z.string(),
  paidPaise: PaiseSchema,
  refundedPaise: PaiseSchema,
  amountPaise: PaiseSchema,
  cancelTicket: z.boolean(),
});
