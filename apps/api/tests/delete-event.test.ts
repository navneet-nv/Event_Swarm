import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import '../src/scripts/models.ts';
import { CallListModel } from '../src/modules/calls/call.models.ts';
import { ImportRowModel } from '../src/modules/imports/import.models.ts';
import { CampaignModel, DeliveryModel } from '../src/modules/messages/campaign.models.ts';
import { PaymentModel } from '../src/modules/payments/payment.models.ts';
import { makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

describe('deleting an event', () => {
  useTestDb();
  const app = testApp();
  let world: World;
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
  });
  const remove = () => world.call('delete', world.base);
  const scope = () => ({
    organizationId: new Types.ObjectId(world.org.id),
    eventId: new Types.ObjectId(world.event.id),
  });
  // Money has its own rule
  const MONEY = ['Payment', 'Refund'];
  const ofEvents = () =>
    mongoose.modelNames().filter((name) => mongoose.model(name).schema.path('eventId') && !MONEY.includes(name)); // prettier-ignore

  /** One document in every place that belongs to events, as far as this needs it. */
  async function fillEverything(eventId: Types.ObjectId) {
    const { organizationId } = scope();
    const write = { bypassDocumentValidation: true };
    const ids: Types.ObjectId[] = [eventId];
    for (const name of ofEvents()) {
      // Whatever has to be different from others, is
      const own = Object.fromEntries(
        ['code', 'hash', 'keyHash', 'joinCode', 'key', 'name'].map((field) => [
          field,
          randomUUID(),
        ]),
      );
      const links = Object.fromEntries(
        ['registrationId', 'judgeId', 'teamId', 'listId', 'doorId', 'scanId'].map((field) => [field, new Types.ObjectId()]), // prettier-ignore
      );
      const doc = { organizationId, eventId, number: 99, status: 'finished', ...own, ...links };
      const { insertedId } = await mongoose.model(name).collection.insertOne(doc, write);
      ids.push(insertedId);
    }
    const [, ...rest] = ids;
    const at = (name: string) => rest[ofEvents().indexOf(name)];
    await DeliveryModel.collection.insertOne({ organizationId, campaignId: at('Campaign'), personId: new Types.ObjectId() }, write); // prettier-ignore
    await ImportRowModel.collection.insertOne({ organizationId, importId: at('Import'), number: 1 }, write); // prettier-ignore
    return ids.map(String);
  }
  /** What the database still says about these, without the log, which only grows. */
  async function placesWith(ids: string[]) {
    const db = mongoose.connection;
    const names = (await db.listCollections())
      .map(({ name }) => name)
      .filter((name) => name !== 'audit_log');
    const found: string[] = [];
    for (const name of names) {
      const text = JSON.stringify(await db.collection(name).find({}).toArray());
      if (ids.some((id) => text.includes(id))) found.push(name);
    }
    return found;
  }

  it('leaves nothing of it behind, and nothing of another one is gone', async () => {
    const other = new Types.ObjectId();
    const kept = await fillEverything(other);
    const ids = await fillEverything(scope().eventId);
    expect((await placesWith(ids)).length).toBeGreaterThan(20);
    const before = await placesWith(kept);
    expect((await remove()).status).toBe(204);
    expect(await placesWith(ids)).toEqual([]);
    expect(await placesWith(kept)).toEqual(before);
  });

  it('is refused when somebody has paid for it, because those records have to stay', async () => {
    await PaymentModel.create([{ ...scope(), registrationId: new Types.ObjectId(), orderId: 'order_1', amountPaise: 100, status: 'paid', checkedAt: new Date() }]); // prettier-ignore
    const res = await remove();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ type: 'urn:elswarm:problem:event-has-payments' });
    expect((await world.call('get', world.base)).status).toBe(200);
    expect(await PaymentModel.countDocuments({ organizationId: world.org.id })).toBe(1);
  });

  it('waits until messages and calls have ended', async () => {
    const values = { ...scope(), subject: 'Hi', text: 'Hi', by: new Types.ObjectId(), touchedAt: new Date() }; // prettier-ignore
    const sending = await new CampaignModel(values).save();
    expect((await remove()).body).toMatchObject({ type: 'urn:elswarm:problem:event-is-busy' });
    await CampaignModel.updateOne({ organizationId: world.org.id, _id: sending._id }, { status: 'stopped' }); // prettier-ignore
    await CallListModel.collection.insertOne({ ...scope(), status: 'calling' });
    expect((await remove()).status).toBe(409);
    await CallListModel.collection.updateMany(scope(), { $set: { status: 'finished' } });
    expect((await remove()).status).toBe(204);
  });
});
