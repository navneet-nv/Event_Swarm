import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

const reference = (name: string) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
  immutable: true,
});
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

/** One answer for each ticket. Organisers read it without a name. */
export type FeedbackDoc = Tenant & {
  registrationId: Types.ObjectId;
  stars: number;
  comment: string;
  createdAt: Date;
};
const feedbackSchema = new Schema<FeedbackDoc>(
  {
    eventId: reference('Event'),
    registrationId: reference('Registration'),
    stars: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: '' },
  },
  { timestamps: { updatedAt: false } },
);
feedbackSchema.plugin(tenantGuard);
feedbackSchema.index({ organizationId: 1, registrationId: 1 }, { unique: true });
feedbackSchema.index({ organizationId: 1, eventId: 1, createdAt: -1, _id: -1 });
export const FeedbackModel = model<FeedbackDoc>('Feedback', feedbackSchema, 'feedback');

/**
 * Anybody who reads the code on a certificate may ask whether it is real. They belong to no organisation, so
 * it has no tenant guard. It says what is printed on the paper, and nothing else.
 */
export type CertificateDoc = {
  /** The code. */
  _id: string;
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  registrationId: Types.ObjectId;
  /** As it was on the day when it was made. A certificate does not change when an event is renamed. */
  name: string;
  text: string;
  event: string;
  organization: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  createdAt: Date;
};
const text = { type: String, required: true, immutable: true };
const moment = { type: Date, required: true, immutable: true };
const certificateSchema = new Schema<CertificateDoc>(
  {
    _id: { type: String, required: true },
    organizationId: reference('Organization'),
    eventId: reference('Event'),
    registrationId: { ...reference('Registration'), unique: true },
    name: text,
    text,
    event: text,
    organization: text,
    startsAt: moment,
    endsAt: moment,
    timezone: text,
  },
  { timestamps: { updatedAt: false }, strict: 'throw', versionKey: false },
);
certificateSchema.index({ organizationId: 1, eventId: 1 });
export const CertificateModel = model<CertificateDoc>(
  'Certificate',
  certificateSchema,
  'certificates',
);
