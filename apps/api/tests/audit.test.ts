import type { AuditEntry } from '@elswarm/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/lib/logger.ts';
import { AuditModel } from '../src/modules/audit/audit.model.ts';
import { brokenSeals, sealAuditLog } from '../src/modules/audit/seal.ts';
import { SealModel } from '../src/modules/audit/seal.model.ts';
import { makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
/** Straight into the database, where somebody with the password could write as well. */
const log = () => AuditModel.collection;
/** Three days with a few entries each. */
async function makeDays() {
  const rows = await log().find().toArray();
  await log().deleteMany({});
  await log().insertMany(
    [4, 3, 2].flatMap((days) => rows.map(({ _id: _, ...row }) => ({ ...row, at: daysAgo(days) }))),
  );
}

it('can be read in pages, newest first', async () => {
  const path = `/orgs/${world.org.id}/audit`;
  const all: AuditEntry[] = [];
  let cursor: string | null = '';
  while (cursor !== null) {
    const res = await world.call('get', `${path}?limit=2${cursor && `&cursor=${cursor}`}`);
    const page = res.body as { data: AuditEntry[]; nextCursor: string | null };
    all.push(...page.data);
    cursor = page.nextCursor;
  }
  expect(all.map(({ action }) => action)).toEqual([
    'session.created',
    'person.created',
    'room.created',
    'event.created',
    'organization.created',
  ]);
  expect(all.every(({ by }) => by.name === 'Test asha')).toBe(true);
});

describe('the daily seal', () => {
  it('is made once for each finished day', async () => {
    await makeDays();
    const made = await sealAuditLog(logger);
    // Yesterday was empty, and has a seal that says so
    expect(made.map(({ count }) => count)).toEqual([5, 5, 5, 0]);
    expect(made.at(-1)?._id).toBe(daysAgo(1).toISOString().slice(0, 10));
    expect(await sealAuditLog(logger)).toEqual([]);
    expect(await brokenSeals()).toEqual([]);
  });

  it.each([
    ['an entry is changed', () => log().updateOne({ at: { $lt: daysAgo(2.5) } }, { $set: { actor: 'x' } })], // prettier-ignore
    ['an entry is deleted', () => log().deleteOne({ at: { $lt: daysAgo(2.5) } })],
    ['an entry is added', () => log().insertOne({ organizationId: 1, actor: 'x', at: daysAgo(3) }, { bypassDocumentValidation: true })], // prettier-ignore
    [
      'an entry is deleted and the seal of that day is made again',
      async () => {
        const seals = await SealModel.collection.find().sort({ _id: 1 }).toArray();
        await log().deleteOne({ at: { $lt: daysAgo(3.5) } });
        await SealModel.collection.deleteMany({});
        // A perfect seal for the changed day. Only the days after it still know the old one.
        const [forged] = await sealAuditLog(logger);
        await SealModel.collection.deleteMany({});
        await SealModel.collection.insertMany([forged as never, ...seals.slice(1)]);
      },
    ],
  ])('breaks when %s', async (_label, tamper) => {
    await makeDays();
    await sealAuditLog(logger);
    await tamper();
    expect(await brokenSeals()).not.toEqual([]);
  });

  it('cannot be changed through the code', async () => {
    await makeDays();
    await sealAuditLog(logger);
    await expect(SealModel.updateOne({}, { count: 0 })).rejects.toThrow(/cannot be changed/);
    await expect(AuditModel.deleteMany({ organizationId: world.org.id })).rejects.toThrow(
      /cannot be changed/,
    );
  });
});
