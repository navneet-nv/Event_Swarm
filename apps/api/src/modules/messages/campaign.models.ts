import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export const CAMPAIGN_STATUSES = ['sending', 'finished', 'stopped'] as const;
export const DELIVERY_STATUSES = [
  'pending',
  /** The service is being asked at this moment. After a crash nobody knows how that ended. */
  'attempting',
  'sent',
  'failed',
  /** It may have arrived or not. It is never sent again by itself. */
  'unknown',
  'cancelled',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** One message to many people. */
export type CampaignDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  subject: string;
  text: string;
  status: (typeof CAMPAIGN_STATUSES)[number];
  by: Types.ObjectId;
  /** When a worker last looked after it. */
  touchedAt: Date;
  createdAt: Date;
};
const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
const campaignSchema = new Schema<CampaignDoc>(
  {
    eventId: reference('Event'),
    subject: { type: String, required: true, immutable: true },
    text: { type: String, required: true, immutable: true },
    status: { type: String, enum: CAMPAIGN_STATUSES, default: 'sending' },
    by: reference('User'),
    touchedAt: { type: Date, required: true },
  },
  { timestamps: { updatedAt: false } },
);
campaignSchema.plugin(tenantGuard);
campaignSchema.index({ organizationId: 1, status: 1, touchedAt: 1 });
export const CampaignModel = model<CampaignDoc>('Campaign', campaignSchema, 'campaigns');

/** One message to one person, with a state of its own. */
export type DeliveryDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  campaignId: Types.ObjectId;
  personId: Types.ObjectId;
  address: string;
  status: DeliveryStatus;
  attempts: number;
  /** Not before this time, when the service asked us to wait. */
  notBefore: Date;
  attemptedAt: Date | null;
  doneAt: Date | null;
  providerId: string | null;
  problem: string | null;
};
const deliverySchema = new Schema<DeliveryDoc>({
  campaignId: reference('Campaign'),
  personId: reference('Person'),
  address: { type: String, default: '', immutable: true },
  status: { type: String, enum: DELIVERY_STATUSES, required: true },
  attempts: { type: Number, default: 0 },
  notBefore: { type: Date, default: () => new Date(0) },
  attemptedAt: { type: Date, default: null },
  doneAt: { type: Date, default: null },
  providerId: { type: String, default: null },
  problem: { type: String, default: null },
});
deliverySchema.plugin(tenantGuard);
// Nobody is in one campaign twice, whatever the code does
deliverySchema.index({ organizationId: 1, campaignId: 1, personId: 1 }, { unique: true });
deliverySchema.index({ organizationId: 1, personId: 1 });
deliverySchema.index({ organizationId: 1, campaignId: 1, status: 1, notBefore: 1, _id: 1 });
export const DeliveryModel = model<DeliveryDoc>('Delivery', deliverySchema, 'deliveries');
