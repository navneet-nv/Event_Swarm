import mongoose, { model, Schema, type ClientSession, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const REASONS = ['unsubscribed', 'bounced', 'complained', 'no_more_calls'] as const;
export type Reason = (typeof REASONS)[number];

/** Email addresses and phone numbers that an organisation must not use any more. Kept also when a person is deleted. */
type SuppressionDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  address: string;
  reason: Reason;
  at: Date;
};
const suppressionSchema = new Schema<SuppressionDoc>({
  address: { type: String, required: true, immutable: true },
  reason: { type: String, enum: REASONS, required: true },
  at: { type: Date, required: true },
});
suppressionSchema.plugin(tenantGuard);
suppressionSchema.index({ organizationId: 1, address: 1 }, { unique: true });
export const SuppressionModel = model<SuppressionDoc>(
  'Suppression',
  suppressionSchema,
  'suppressions',
);

/** The first reason stays. Safe to do again. */
export async function suppress(
  organizationId: string,
  address: string,
  reason: Reason,
): Promise<void> {
  await SuppressionModel.updateOne(
    { organizationId, address: address.toLowerCase() },
    { $setOnInsert: { reason, at: new Date() } },
    { upsert: true },
  );
}

/** An address that does not exist, or whose owner marked us as unwanted. Nothing at all goes there. */
export async function isDead(organizationId: string, address: string): Promise<boolean> {
  const reason = mongoose.trusted({ $in: ['bounced', 'complained'] satisfies Reason[] });
  const found = await SuppressionModel.exists({
    organizationId,
    address: address.toLowerCase(),
    reason,
  });
  return found !== null;
}

/** Which of these addresses must not get anything. */
export async function suppressedOf(
  organizationId: string,
  addresses: string[],
  session: ClientSession | null = null,
): Promise<Set<string>> {
  if (addresses.length === 0) return new Set();
  const address = mongoose.trusted({ $in: addresses.map((one) => one.toLowerCase()) });
  const found = await SuppressionModel.find({ organizationId, address })
    .session(session)
    .lean<SuppressionDoc[]>();
  return new Set(found.map((one) => one.address));
}
