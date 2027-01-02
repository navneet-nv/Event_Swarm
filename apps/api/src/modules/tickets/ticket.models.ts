import {
  REGISTRATION_STATUSES,
  type Question,
  type Registration,
  type TicketType,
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
  default: 0,
  min: 0,
  validate: { validator: Number.isInteger, message: 'Money is a whole number of paise' },
};
type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId; eventId: Types.ObjectId };

export type TicketTypeDoc = Tenant &
  Pick<
    TicketType,
    'name' | 'description' | 'limit' | 'isOpen' | 'taken' | 'version' | 'pricePaise'
  > & {
    closesAt: Date | null;
  };
const typeSchema = new Schema<TicketTypeDoc>(
  {
    eventId: reference('Event'),
    name: { type: String, required: true },
    description: { type: String, default: '' },
    limit: { type: Number, default: null },
    isOpen: { type: Boolean, default: true },
    closesAt: { type: Date, default: null },
    pricePaise: paise,
    /** Counted here and not by looking, so that two people cannot take the last place. */
    taken: { type: Number, default: 0 },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
typeSchema.plugin(tenantGuard);
typeSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
export const TicketTypeModel = model<TicketTypeDoc>('TicketType', typeSchema, 'ticket_types');

/** What an event asks the people who register. */
type FormDoc = Tenant & { questions: Question[] };
const formSchema = new Schema<FormDoc>({
  eventId: reference('Event'),
  questions: { type: [Schema.Types.Mixed], default: [] } as never,
});
formSchema.plugin(tenantGuard);
formSchema.index({ organizationId: 1, eventId: 1 }, { unique: true });
export const FormModel = model<FormDoc>('RegistrationForm', formSchema, 'registration_forms');

/** In these states somebody has a place, or will get one. */
export const LIVE = ['unconfirmed', 'unpaid', 'confirmed', 'waiting'] as const;

export type Consent = { to: 'news'; wording: string; at: Date };
export type RegistrationDoc = Tenant &
  Pick<Registration, 'name' | 'email' | 'status' | 'answers' | 'mail' | 'code'> & {
    ticketTypeId: Types.ObjectId;
    /** What it costs for this person, from the moment when they registered. */
    pricePaise: number;
    consents: Consent[];
    /** When an unconfirmed place is given to somebody else. */
    heldUntil: Date | null;
    personId: Types.ObjectId | null;
    checkedInAt: Date | null;
    /** What they want to see, for their own page and calendar. */
    savedSessions?: Types.ObjectId[];
    /** When everything about the person was deleted. */
    erasedAt?: Date | null;
    searchText: string;
    createdAt: Date;
    changedAt: Date;
  };
const registrationSchema = new Schema<RegistrationDoc>(
  {
    eventId: reference('Event'),
    ticketTypeId: reference('TicketType'),
    code: { type: String, required: true, immutable: true },
    name: { type: String, required: true },
    email: { type: String, default: null },
    status: { type: String, enum: REGISTRATION_STATUSES, required: true },
    pricePaise: { ...paise, immutable: true },
    answers: { type: [{ _id: false, question: String, answer: String }], default: [] },
    consents: { type: [{ _id: false, to: String, wording: String, at: Date }], default: [] },
    heldUntil: { type: Date, default: null },
    mail: { type: String, enum: ['sent', 'failed', null], default: null },
    personId: { type: Schema.Types.ObjectId, ref: 'Person', default: null },
    checkedInAt: { type: Date, default: null },
    savedSessions: { type: [Schema.Types.ObjectId], default: [] },
    erasedAt: { type: Date, default: null },
    searchText: { type: String, required: true },
  },
  // The phones at the doors ask for what has changed
  { timestamps: { createdAt: 'createdAt', updatedAt: 'changedAt' } },
);
registrationSchema.plugin(tenantGuard);
// One address has one ticket for an event, whatever the code does
registrationSchema.index(
  { organizationId: 1, eventId: 1, email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: 'string' }, status: { $in: [...LIVE] } },
  },
);
registrationSchema.index({ organizationId: 1, eventId: 1, createdAt: -1, _id: -1 });
registrationSchema.index({ organizationId: 1, ticketTypeId: 1, status: 1, createdAt: 1, _id: 1 });
registrationSchema.index({ organizationId: 1, status: 1, heldUntil: 1 });
registrationSchema.index({ organizationId: 1, personId: 1 });
registrationSchema.index({ organizationId: 1, eventId: 1, changedAt: 1 });
export const RegistrationModel = model<RegistrationDoc>(
  'Registration',
  registrationSchema,
  'registrations',
);

/**
 * Which registration belongs to a code. It is asked by people who belong to no organisation, so it has
 * no tenant guard, like the public addresses of events. The code is the permission.
 */
type CodeDoc = { _id: string; organizationId: Types.ObjectId; registrationId: Types.ObjectId };
const codeSchema = new Schema<CodeDoc>(
  {
    _id: { type: String, required: true },
    organizationId: { type: Schema.Types.ObjectId, required: true },
    registrationId: { type: Schema.Types.ObjectId, required: true, unique: true },
  },
  { strict: 'throw', versionKey: false },
);
export const TicketCodeModel = model<CodeDoc>('TicketCode', codeSchema, 'ticket_codes');
