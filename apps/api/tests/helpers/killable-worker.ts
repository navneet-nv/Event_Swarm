import { createJobSender } from '../../src/jobs/job-sender.ts';
import { createProcessors } from '../../src/jobs/processors.ts';
import { startWorkers } from '../../src/jobs/workers.ts';
import { connectDb } from '../../src/lib/db.ts';
import { createDatabaseStorage } from '../../src/modules/files/file-storage.ts';
import { createLogger } from '../../src/lib/logger.ts';
import { createWorkerRedis } from '../../src/lib/redis.ts';
import { createCampaignJob } from '../../src/modules/messages/send-campaign.ts';
import { fakeEmail } from './fake-email.ts';
import { noPhone, testLinks } from './links.ts';

// A real worker in a process of its own, for the test that kills it. See campaigns.test.ts.
const [mongoUri = '', redisUrl = '', prefix = '', sentKey = ''] = process.argv.slice(2);
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
await connectDb(mongoUri, { autoIndex: false });
const connection = createWorkerRedis(redisUrl, logger);
const jobs = createJobSender({ connection, logger, prefix });
const email = fakeEmail(connection, sentKey, { takesMs: 30 });
startWorkers({
  connection,
  logger,
  prefix,
  processors: {
    ...createProcessors({
      jobs,
      logger,
      email,
      files: createDatabaseStorage(),
      scan: null,
      links: testLinks,
      ...noPhone,
    }),
    'campaign.send': createCampaignJob({
      jobs,
      email,
      links: testLinks,
      staleMs: 1000,
    }),
  },
  onFailed: () => Promise.resolve(),
  times: { lockMs: 1000 },
});
