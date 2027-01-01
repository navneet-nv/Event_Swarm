import mongoose from 'mongoose';
import { loadEnvOrExit } from '../config/load-env.ts';
import { applyCollectionRules } from '../lib/collection-rules.ts';
import { connectDb, disconnectDb } from '../lib/db.ts';
import { createLogger } from '../lib/logger.ts';
import './models.ts';

// Production never builds indexes on boot; run this after a deploy that changes them.
const env = loadEnvOrExit();
const logger = createLogger(env);

await connectDb(env.MONGODB_URI, { autoIndex: false });
await applyCollectionRules();
for (const name of mongoose.modelNames()) {
  // Creates missing indexes and leaves others alone: dropping one should be a deliberate act
  await mongoose.model(name).createIndexes();
  logger.info({ model: name }, 'indexes are in place');
}
await disconnectDb();
