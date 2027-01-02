import { randomInt } from 'node:crypto';
import { model, Schema, type ClientSession, type Types } from 'mongoose';

/**
 * Which event belongs to a public address. It is asked by people who belong to no organisation, so it
 * has no tenant guard. It says nothing that is not public: where an event is, not what is in it.
 */
type AddressDoc = { _id: string; organizationId: Types.ObjectId; eventId: Types.ObjectId };

const addressSchema = new Schema<AddressDoc>(
  {
    _id: { type: String, required: true },
    organizationId: { type: Schema.Types.ObjectId, required: true },
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true, unique: true },
  },
  { strict: 'throw', versionKey: false },
);
export const AddressModel = model<AddressDoc>('PublicAddress', addressSchema, 'public_addresses');

// Without letters that look like others, because people read addresses aloud
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

/** "Demo Fest 2027!" becomes demo-fest-2027-4k2m. A name without Latin letters becomes event-4k2m. */
export function makeSlug(name: string): string {
  const words = name
    // "ã" becomes "a" and a sign of its own, which goes
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '');
  const end = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  return `${words || 'event'}-${end}`;
}

export async function insertAddress(
  slug: string,
  organizationId: string,
  eventId: string,
  session: ClientSession,
): Promise<void> {
  await AddressModel.create([{ _id: slug, organizationId, eventId }], { session });
}

export async function findAddress(
  slug: string,
): Promise<{ organizationId: string; eventId: string } | null> {
  const found = await AddressModel.findOne({ _id: slug }).lean<AddressDoc>();
  return (
    found && { organizationId: found.organizationId.toString(), eventId: found.eventId.toString() }
  );
}

export async function removeAddress(eventId: string, session: ClientSession): Promise<void> {
  await AddressModel.deleteOne({ eventId }, { session });
}
