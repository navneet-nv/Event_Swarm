import { EVENT_STATUSES, SESSION_STATUSES, type Event, type Session } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

type Tenant = { _id: Types.ObjectId; organizationId: Types.ObjectId };

export type EventDoc = Tenant & {
  name: string;
  timezone: string;
  startsAt: Date;
  endsAt: Date;
  status: Event['status'];
  version: number;
};
const eventSchema = new Schema<EventDoc>(
  {
    name: { type: String, required: true, maxlength: 200 },
    timezone: { type: String, required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: EVENT_STATUSES, default: 'draft' },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
eventSchema.plugin(tenantGuard);
eventSchema.index({ organizationId: 1, startsAt: 1, _id: 1 });
export const EventModel = model<EventDoc>('Event', eventSchema, 'events');

export type RoomDoc = Tenant & {
  eventId: Types.ObjectId;
  name: string;
  capacity: number | null;
  bookings: number;
};
const roomSchema = new Schema<RoomDoc>({
  eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
  name: { type: String, required: true, maxlength: 200 },
  capacity: { type: Number, default: null, min: 1 },
  /** Counts up with every booking. See lockRoom in session.repo.ts. */
  bookings: { type: Number, default: 0 },
});
roomSchema.plugin(tenantGuard);
roomSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
export const RoomModel = model<RoomDoc>('Room', roomSchema, 'rooms');

export type SessionDoc = Tenant & {
  eventId: Types.ObjectId;
  roomId: Types.ObjectId | null;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: Session['status'];
  version: number;
};
const sessionSchema = new Schema<SessionDoc>(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
    title: { type: String, required: true, maxlength: 300 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: SESSION_STATUSES, default: 'draft' },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
sessionSchema.plugin(tenantGuard);
sessionSchema.index({ organizationId: 1, eventId: 1, startsAt: 1, _id: 1 });
sessionSchema.index({ organizationId: 1, roomId: 1, startsAt: 1 });
export const SessionModel = model<SessionDoc>('Session', sessionSchema, 'sessions');
