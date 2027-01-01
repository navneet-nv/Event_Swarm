import { model, Schema, type Types } from 'mongoose';

/** One document for each organisation that is stopped, and "everywhere" for the whole system. */
export type StopDoc = { _id: string; by: string; at: Date };

export const EVERYWHERE = 'everywhere';
export const stopId = (organizationId: string | Types.ObjectId) =>
  `org:${organizationId.toString()}`;

export const StopModel = model<StopDoc>(
  'Stop',
  new Schema<StopDoc>(
    {
      _id: { type: String, required: true },
      by: { type: String, required: true },
      at: { type: Date, required: true },
    },
    { strict: 'throw', versionKey: false },
  ),
  'stops',
);
