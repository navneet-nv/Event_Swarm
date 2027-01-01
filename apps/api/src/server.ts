import { createApp } from './app.ts';
import { createAuth } from './auth/index.ts';
import { loadEnvOrExit } from './config/load-env.ts';
import { connectServicesOrExit } from './lib/connect-services.ts';
import { disconnectDb, isDbReady } from './lib/db.ts';
import { createHttpServer } from './lib/http-server.ts';
import { createLogger } from './lib/logger.ts';
import { closeRedis } from './lib/redis.ts';
import { createShutdown, drain } from './lib/shutdown.ts';
import { createIdempotency } from './middleware/idempotency.ts';
import { createRateLimiter } from './middleware/rate-limit.ts';

const env = loadEnvOrExit();
const logger = createLogger(env);
const redis = await connectServicesOrExit(env, logger);

const app = createApp({
  env,
  logger,
  auth: createAuth(env),
  rateLimiter: createRateLimiter({ redis, logger }),
  idempotency: createIdempotency({ redis, logger }),
  isReady: () => isDbReady() && redis.status === 'ready',
});
const server = createHttpServer(app);
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'api listening'));

const shutdown = createShutdown({
  finishWork: () => drain(server),
  closeResources: async () => {
    await Promise.all([closeRedis(redis), disconnectDb()]);
  },
  logger,
  exit: (code) => process.exit(code),
});
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
