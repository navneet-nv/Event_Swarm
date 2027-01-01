import mongoose from 'mongoose';
import { createApp } from '../../src/app.ts';
import type { AuthProvider } from '../../src/auth/auth-provider.ts';
import { parseEnv } from '../../src/config/env.ts';
import { applyCollectionRules } from '../../src/lib/collection-rules.ts';
import { connectDb, isDbReady } from '../../src/lib/db.ts';
import { createHttpServer } from '../../src/lib/http-server.ts';
import { createLogger } from '../../src/lib/logger.ts';
import { connectRedis } from '../../src/lib/redis.ts';
import { createIdempotency } from '../../src/middleware/idempotency.ts';
import { createRateLimiter } from '../../src/middleware/rate-limit.ts';
import '../../src/scripts/models.ts';
import { validEnv } from '../helpers/test-app.ts';

// What the browser tests of apps/web talk to: the real API, with its own database and Redis keys.
// Only sign-in is replaced. It believes "Bearer e2e:somebody@example.test", which the real one does
// not.
const env = parseEnv({
  ...validEnv,
  LOG_LEVEL: 'error',
  MONGODB_URI: process.env['TEST_MONGODB_URI'] ?? 'mongodb://localhost:27018',
  REDIS_URL: process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6380/15',
});
const logger = createLogger(env);
const uri = new URL(env.MONGODB_URI);
uri.pathname = '/elswarm-e2e';
await connectDb(uri.toString(), { autoIndex: true });
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
await applyCollectionRules();
const redis = await connectRedis(env.REDIS_URL, logger);

const auth: AuthProvider = {
  middleware: (_req, _res, next) => next(),
  getClerkUserId: (req) =>
    /^Bearer e2e:(\S+@example\.test)$/.exec(req.get('authorization') ?? '')?.[1] ?? null,
  fetchProfile: (email) => Promise.resolve({ email, name: email.split('@')[0] ?? email }),
  fetchVerifiedEmails: (email) => Promise.resolve([email.toLowerCase()]),
  deleteUser: () => Promise.resolve(),
};
const prefix = 'elswarm-e2e';
const app = createApp({
  env,
  logger,
  auth,
  rateLimiter: createRateLimiter({ redis, logger, prefix }),
  idempotency: createIdempotency({ redis, logger, prefix }),
  isReady: () => isDbReady() && redis.status === 'ready',
});
createHttpServer(app).listen(4100);
