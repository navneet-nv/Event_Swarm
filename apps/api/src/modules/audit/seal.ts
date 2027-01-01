import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { canonical } from '../../lib/hash.ts';
import type { Logger } from '../../lib/logger.ts';
import { AuditModel } from './audit.model.ts';
import { SealModel, type SealDoc } from './seal.model.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const dayAfter = (day: string) => dayOf(new Date(Date.parse(day) + DAY_MS));

/** Reads the log of a day for all organisations, which only this job may do. */
async function read(day: string, previous: string): Promise<SealDoc> {
  const hash = createHash('sha256').update(previous);
  let count = 0;
  // The driver and not the model: the tenant guard rightly refuses a query without an organisation
  const rows = AuditModel.collection
    .find({ at: { $gte: new Date(day), $lt: new Date(dayAfter(day)) } })
    .sort({ _id: 1 });
  for await (const row of rows) {
    hash.update(`\n${canonical(row)}`);
    count += 1;
  }
  return { _id: day, count, hash: hash.digest('hex'), previous };
}

/**
 * Seals every finished day that has no seal yet. The hash also goes to the log of the server, which
 * is kept somewhere else: who changes the database cannot change it there.
 */
export async function sealAuditLog(logger: Logger, now = new Date()): Promise<SealDoc[]> {
  const last = await SealModel.findOne().sort({ _id: -1 }).lean<SealDoc>();
  const first = await AuditModel.collection.find().sort({ at: 1 }).limit(1).next();
  if (!first) return [];
  const made: SealDoc[] = [];
  let previous = last?.hash ?? '';
  let day = last ? dayAfter(last._id) : dayOf(first['at'] as Date);
  for (; day < dayOf(now); day = dayAfter(day)) {
    const seal = await read(day, previous);
    await SealModel.create(seal);
    logger.info({ day, count: seal.count, hash: seal.hash }, 'audit log sealed');
    made.push(seal);
    previous = seal.hash;
  }
  return made;
}

/** The days whose audit log is not what it was when it was sealed. */
export async function brokenSeals(): Promise<string[]> {
  const broken: string[] = [];
  let previous = '';
  const seals = await SealModel.find(mongoose.trusted({})).sort({ _id: 1 }).lean<SealDoc[]>();
  for (const seal of seals) {
    const now = await read(seal._id, seal.previous);
    if (now.hash !== seal.hash || seal.previous !== previous) broken.push(seal._id);
    previous = seal.hash;
  }
  return broken;
}
