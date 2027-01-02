import mongoose, { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { inTransaction } from '../src/lib/db.ts';
import { MissingTenantError, tenantGuard } from '../src/lib/tenant-guard.ts';
import { AuditModel } from '../src/modules/audit/audit.model.ts';
import { append } from '../src/modules/audit/audit.repo.ts';
import { EventModel } from '../src/modules/events/event.models.ts';
import { SessionModel } from '../src/modules/schedule/schedule.models.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const organizationId = new Types.ObjectId();
const times = { startsAt: new Date('2027-03-01T09:00Z'), endsAt: new Date('2027-03-01T10:00Z') };
const event = { organizationId, name: 'Fest', timezone: 'Asia/Kolkata', ...times };

/** Models without an organisation. Everyone's rows are in reach of a query, so each is a decision. */
const WITHOUT_GUARD = [
  'AuditSeal', // One hash for the log of all organisations. It says nothing about any of them.
  'Certificate', // Asked by anybody who reads the code on a paper. Says what is printed there
  'Membership',
  'Organization',
  'PaymentOwner', // News about a payment names no organisation. Says whose it is, and nothing else
  'PublicAddress', // Asked by visitors, who belong to none. Says where an event is, not what is in it.
  'Stop', // Also has the switch for everybody
  'TicketCode', // Asked by whoever holds a ticket. The code cannot be guessed and is the permission
  'User',
];

describe('a query that forgets the organisation', () => {
  const some = mongoose.trusted({ $ne: null });
  const filters: [string, Record<string, unknown>][] = [
    ['nothing', {}],
    ['only an ID', { _id: new Types.ObjectId() }],
    ['any organisation', { organizationId: some }],
    ['an empty organisation', { organizationId: null }],
    ['one of two conditions', { $or: [{ organizationId }, { name: 'x' }] }],
  ];
  it.each(filters)('is refused when it names %s', async (_label, filter) => {
    const calls = [
      EventModel.find(filter),
      EventModel.findOne(filter),
      EventModel.countDocuments(filter),
      EventModel.distinct('name', filter),
      EventModel.updateOne(filter, { name: 'x' }),
      EventModel.updateMany(filter, { name: 'x' }),
      EventModel.findOneAndUpdate(filter, { name: 'x' }),
      EventModel.replaceOne(filter, event),
      EventModel.findOneAndReplace(filter, event),
      EventModel.deleteOne(filter),
      EventModel.deleteMany(filter),
      EventModel.findOneAndDelete(filter),
      EventModel.aggregate([{ $match: filter }]),
    ];
    for (const call of calls) await expect(call.exec()).rejects.toThrow(MissingTenantError);
  });

  it('is refused for shortcuts that take no filter', async () => {
    await expect(EventModel.findById(new Types.ObjectId()).exec()).rejects.toThrow(
      MissingTenantError,
    );
    await expect(EventModel.findByIdAndDelete(new Types.ObjectId()).exec()).rejects.toThrow(
      MissingTenantError,
    );
    await expect(EventModel.estimatedDocumentCount().exec()).rejects.toThrow(MissingTenantError);
    await expect(EventModel.aggregate([{ $limit: 1 }]).exec()).rejects.toThrow(MissingTenantError);
    await expect(EventModel.bulkWrite([{ deleteMany: { filter: {} } }])).rejects.toThrow(
      MissingTenantError,
    );
  });

  it('is fine when it names one', async () => {
    await EventModel.create(event);
    expect(await EventModel.find({ organizationId })).toHaveLength(1);
    expect(await EventModel.aggregate([{ $match: { organizationId } }])).toHaveLength(1);
    expect(await EventModel.find({ organizationId: new Types.ObjectId() })).toHaveLength(0);
  });
});

it('no document can be made without an organisation or move to another one', async () => {
  const { organizationId: _none, ...orphan } = event;
  await expect(EventModel.create(orphan)).rejects.toThrow(/organizationId/);
  await EventModel.create(event);
  const thief = { organizationId: new Types.ObjectId() };
  await expect(EventModel.updateOne({ organizationId }, thief)).rejects.toThrow(MissingTenantError);
  await expect(EventModel.updateOne({ organizationId }, { $set: thief })).rejects.toThrow(
    MissingTenantError,
  );
});

it('every model has the guard, unless it is listed in this file', () => {
  // The field alone is not enough: a model can have it and still be searched without it
  const hasGuard = (name: string) => {
    const { plugins } = mongoose.model(name).schema as unknown as { plugins: { fn: unknown }[] };
    return plugins.some(({ fn }) => fn === tenantGuard);
  };
  const unguarded = mongoose.modelNames().filter((name) => !hasGuard(name));
  expect(unguarded.toSorted()).toEqual(WITHOUT_GUARD);
});

describe('MongoDB itself refuses', () => {
  const raw = () => SessionModel.collection;
  const session = { organizationId, eventId: new Types.ObjectId(), status: 'draft', ...times };

  it('a session that ends before it starts, or belongs to nobody', async () => {
    await expect(raw().insertOne(session)).resolves.toBeDefined();
    const bad = [
      { ...session, endsAt: times.startsAt },
      { ...session, organizationId: 'text' },
      { ...session, status: 'maybe' },
    ];
    for (const doc of bad) {
      const { ...copy } = doc;
      await expect(raw().insertOne({ ...copy, _id: new Types.ObjectId() })).rejects.toThrow(
        /failed validation/,
      );
    }
  });
});

it('the audit log only grows', async () => {
  const entry = {
    organizationId: organizationId.toString(),
    actor: 'u',
    action: 'a',
    subjectId: 's',
  };
  await inTransaction((tx) => append(entry, tx));
  const saved = await AuditModel.findOne({ organizationId });
  if (!saved) throw new Error('not saved');
  saved.actor = 'somebody else';
  await expect(saved.save()).rejects.toThrow('cannot be changed');
  for (const change of [
    AuditModel.updateOne({ organizationId }, { actor: 'x' }),
    AuditModel.deleteMany({ organizationId }),
    AuditModel.findOneAndDelete({ organizationId }),
  ]) {
    await expect(change.exec()).rejects.toThrow('cannot be changed');
  }
});

it('an audit entry goes when its change is undone', async () => {
  const entry = {
    organizationId: organizationId.toString(),
    actor: 'u',
    action: 'a',
    subjectId: 's',
  };
  const undone = inTransaction(async (tx) => {
    await append(entry, tx);
    throw new Error('the change failed after all');
  });
  await expect(undone).rejects.toThrow('after all');
  expect(await AuditModel.countDocuments({ organizationId })).toBe(0);
});
