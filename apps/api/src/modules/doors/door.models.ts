import { SCAN_RESULTS, type ScanResult } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

/** One phone that lets people in. Whoever holds it has no account. */
export type DoorDoc = Tenant & {
  name: string;
  /** SHA-256. The key itself is in the link and never stored. */
  keyHash: string;
  expiresAt: Date;
  lastSeenAt: Date | null;
  /** When it was taken back. It stays in the list, because its scans do. */
  closedAt: Date | null;
};
const doorSchema = new Schema<DoorDoc>({
  eventId: reference('Event'),
  name: { type: String, required: true, immutable: true },
  keyHash: { type: String, required: true, immutable: true, unique: true },
  expiresAt: { type: Date, required: true, immutable: true },
  lastSeenAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
});
doorSchema.plugin(tenantGuard);
doorSchema.index({ organizationId: 1, eventId: 1, _id: 1 });
export const DoorModel = model<DoorDoc>('Door', doorSchema, 'doors');

/** Every look at a ticket, also those that were refused. */
export type ScanDoc = Tenant & {
  doorId: Types.ObjectId;
  /** From the phone. */
  scanId: string;
  registrationId: Types.ObjectId | null;
  at: Date;
  wasLetIn: boolean;
  result: ScanResult;
};
const scanSchema = new Schema<ScanDoc>({
  eventId: reference('Event'),
  doorId: reference('Door'),
  scanId: { type: String, required: true, immutable: true },
  registrationId: { type: Schema.Types.ObjectId, ref: 'Registration', default: null },
  at: { type: Date, required: true },
  wasLetIn: { type: Boolean, required: true },
  result: { type: String, enum: SCAN_RESULTS, required: true },
});
scanSchema.plugin(tenantGuard);
// A phone sends its scans again until it gets an answer
scanSchema.index({ organizationId: 1, doorId: 1, scanId: 1 }, { unique: true });
scanSchema.index({ organizationId: 1, eventId: 1, result: 1, at: -1 });
export const ScanModel = model<ScanDoc>('Scan', scanSchema, 'scans');
