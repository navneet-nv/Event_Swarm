import { EVENT_STATUSES, type Event } from '@elswarm/shared';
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
  /** Counts up with every change to the sessions. See lockSchedule in event.repo.ts. */
  scheduleVersion: number;
};
const eventSchema = new Schema<EventDoc>(
  {
    name: { type: String, required: true },
    timezone: { type: String, required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: { type: String, enum: EVENT_STATUSES, default: 'draft' },
    version: { type: Number, default: 1 },
    scheduleVersion: { type: Number, default: 0 },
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
};
const roomSchema = new Schema<RoomDoc>({
  eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
  name: { type: String, required: true },
  capacity: { type: Number, default: null, min: 1 },
});
roomSchema.plugin(tenantGuard);
roomSchema.index({ organizationId: 1, eventId: 1, name: 1 }, { unique: true });
export const RoomModel = model<RoomDoc>('Room', roomSchema, 'rooms');
