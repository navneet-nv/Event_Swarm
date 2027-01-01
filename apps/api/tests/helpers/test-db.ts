import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';
import { applyCollectionRules } from '../../src/lib/collection-rules.ts';
import { connectDb, disconnectDb } from '../../src/lib/db.ts';
import '../../src/scripts/models.ts';

/** Gives a test file its own database, emptied after every test. */
export function useTestDb(): void {
  beforeAll(async () => {
    const uri = new URL(inject('mongoUri'));
    uri.pathname = `/test-${randomUUID()}`;
    await connectDb(uri.toString(), { autoIndex: true });
    // Unique indexes must exist before tests that rely on them
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    await applyCollectionRules();
  });
  afterEach(async () => {
    // Straight to the driver: the models refuse to delete across organisations, and the audit log at all
    const collections = Object.values(mongoose.models).map((model) => model.collection);
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
  });
  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDb();
  });
}
