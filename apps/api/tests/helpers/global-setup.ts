import { Redis } from 'ioredis';
import { mongo as driver } from 'mongoose';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
    redisUrl: string;
  }
}

// Every test file makes a database of its own and drops it. Redis database 15 keeps test keys away
// from local development, which uses database 0.
const MONGODB_URI = process.env['TEST_MONGODB_URI'] ?? 'mongodb://localhost:27018';
const REDIS_URL = process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6380/15';

export default async function setup(project: TestProject) {
  const mongo = new driver.MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 3000 });
  const redis = new Redis(REDIS_URL, { lazyConnect: true, retryStrategy: () => null });
  redis.on('error', () => undefined);
  try {
    await Promise.all([mongo.connect(), redis.connect()]);
  } catch (error) {
    const message =
      'The tests need MongoDB and Redis: start Docker, then docker compose up -d --wait';
    throw new Error(message, { cause: error });
  } finally {
    await mongo.close();
    redis.disconnect();
  }
  project.provide('mongoUri', MONGODB_URI);
  project.provide('redisUrl', REDIS_URL);
}
