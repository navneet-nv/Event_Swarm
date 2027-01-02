import express from 'express';
import mongoose from 'mongoose';
import { makeEvent } from '../../evals/fixture.ts';
import { createModel } from '../../src/agents/index.ts';
import { createRunner } from '../../src/agents/runner.ts';
import type { Email, EmailSender } from '../../src/email/email-sender.ts';
import { createEmailSender } from '../../src/email/index.ts';
import { createApp } from '../../src/app.ts';
import type { AuthProvider } from '../../src/auth/auth-provider.ts';
import { parseEnv } from '../../src/config/env.ts';
import { applyCollectionRules } from '../../src/lib/collection-rules.ts';
import { createJobSender } from '../../src/jobs/job-sender.ts';
import { createProcessors } from '../../src/jobs/processors.ts';
import { startWorkers } from '../../src/jobs/workers.ts';
import { connectDb, isDbReady } from '../../src/lib/db.ts';
import { createHttpServer } from '../../src/lib/http-server.ts';
import { createCallLinks } from '../../src/modules/calls/call-links.ts';
import { createDatabaseStorage } from '../../src/modules/files/file-storage.ts';
import { createLogger } from '../../src/lib/logger.ts';
import { connectRedis, createWorkerRedis } from '../../src/lib/redis.ts';
import { noteFailedJob } from '../../src/modules/jobs/failed-job.service.ts';
import { createOriginCheck } from '../../src/middleware/cors.ts';
import { listOrganizations } from '../../src/modules/organizations/organization.service.ts';
import { upsertByClerkUserId } from '../../src/modules/users/user.repo.ts';
import { createIdempotency } from '../../src/middleware/idempotency.ts';
import { createRateLimiter } from '../../src/middleware/rate-limit.ts';
import '../../src/scripts/models.ts';
import { createVoice } from '../../src/voice/index.ts';
import { createVoiceServer } from '../../src/voice/voice-server.ts';
import { ruleModel } from '../helpers/fake-model.ts';
import { fakeEars, fakeMouth } from '../helpers/fake-voice.ts';
import { validEnv } from '../helpers/test-app.ts';
import { callLinksTo, testLinks } from '../helpers/links.ts';
import { createPayments } from '../../src/payments/index.ts';
import { startStandInPayments } from '../helpers/stand-in-payments.ts';
import { startStandInPhone } from '../helpers/stand-in-phone.ts';
import { createPhone } from '../../src/phone/index.ts';
import type { SpeechToText } from '../../src/voice/speech.ts';

// What the browser tests of apps/web talk to: the real API, with its own database and Redis keys.
// Only sign-in is replaced. It believes "Bearer e2e:somebody@example.test", which the real one does
// not.
/** `pnpm demo`: the real model and voice from .env, an event to play with, and nothing is deleted. */
const isDemo = process.argv[2] === 'demo';
const sending = { RESEND_API_KEY: 'none', EMAIL_FROM: 'events@example.test' };
const given = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    /^(AI|VOICE|DEEPGRAM|ELEVENLABS|SARVAM|RESEND|EMAIL|TWILIO|PHONE|API|RAZORPAY)_/.test(name),
  ),
);
const env = parseEnv({
  ...validEnv,
  ...(isDemo ? given : sending),
  LOG_LEVEL: 'error',
  MONGODB_URI: process.env['TEST_MONGODB_URI'] ?? 'mongodb://localhost:27018',
  REDIS_URL: process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6380/15',
});
const logger = createLogger(env);
const uri = new URL(env.MONGODB_URI);
const prefix = isDemo ? 'elswarm-demo' : 'elswarm-e2e';
uri.pathname = `/${prefix}`;
await connectDb(uri.toString(), { autoIndex: true });
if (!isDemo) await mongoose.connection.dropDatabase();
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
// No email leaves this computer in the browser tests. They look at what would have been sent instead.
const outbox: Email[] = [];
const email: EmailSender | null = isDemo
  ? createEmailSender(env)
  : {
      perSecond: 100,
      send(message) {
        outbox.push(message);
        return Promise.resolve({ kind: 'sent', providerId: `e2e-${outbox.length}` });
      },
    };
// Nor does any phone ring. Everybody who is called answers, listens, and says one sentence.
const standIn = isDemo
  ? null
  : await startStandInPhone({
      onCall: (callee) => {
        const waiting = setInterval(() => {
          if (callee.heardMs < 1000) return;
          clearInterval(waiting);
          callee.speak(600);
        }, 50);
        return 'answer';
      },
    });
const phone = standIn ? standIn.phone : createPhone(env);
// And no money moves
const bank = isDemo ? null : await startStandInPayments();
const payments = bank ? bank.provider : createPayments(env);
const jobs = createJobSender({ connection: redis, logger, prefix: `${prefix}-jobs` });
startWorkers({
  connection: createWorkerRedis(env.REDIS_URL, logger),
  logger,
  prefix: `${prefix}-jobs`,
  processors: createProcessors({
    jobs,
    logger,
    email,
    files: createDatabaseStorage(),
    scan: null,
    links: testLinks,
    phone,
    payments,
    callLinks: isDemo ? createCallLinks(env) : callLinksTo(4100),
  }),
  onFailed: noteFailedJob,
});
const runner = createRunner({
  model: isDemo ? createModel(env, logger) : ruleModel,
  logger,
  dailyTokens: env.AI_DAILY_TOKENS,
});
// A tone is sent instead of a voice, and this is what is understood in the browser and on the phone
const [browserEars, phoneEars] = [
  fakeEars('The keynote is 30 minutes late').ears,
  fakeEars('Yes, I can come').ears,
];
const ears: SpeechToText = {
  ...browserEars,
  open: (language, listener) =>
    (language === 'en' ? phoneEars : browserEars).open(language, listener),
};
const voice = createVoiceServer({
  voice: isDemo ? createVoice(env) : { ears, mouth: fakeMouth().mouth },
  runner,
  logger,
  secret: env.LINK_SECRET,
  isAllowedOrigin: createOriginCheck(env),
  phone,
});
const app = createApp({
  env,
  logger,
  auth,
  rateLimiter: createRateLimiter({ redis, logger, prefix }),
  idempotency: createIdempotency({ redis, logger, prefix }),
  jobs,
  files: createDatabaseStorage(),
  runner,
  voice,
  phone,
  payments,
  isReady: () => isDbReady() && redis.status === 'ready',
});
const outside = express();
outside.get('/test/emails', (req, res) => {
  res.json(outbox.filter(({ to }) => to === req.query['to']));
});
// What the form of the payment service does when somebody pays
outside.post('/test/pay', (req, res) => {
  const { order } = req.query;
  if (typeof order === 'string') bank?.pay(order);
  res.set('Access-Control-Allow-Origin', '*').status(204).end();
});
const server = createHttpServer(outside.use(app));
voice.attach(server);
// Only this computer: here anybody is believed who they say they are
server.listen(4100, '127.0.0.1');

if (isDemo) {
  const email = 'demo@example.test';
  const demo = await upsertByClerkUserId(email, { email, name: 'demo' });
  if ((await listOrganizations(demo.id)).length === 0) await makeEvent('Robotics Club', { email });
  const say = (what: string, isThere: boolean) =>
    `${what}: ${isThere ? 'connected' : 'no key in apps/api/.env'}`;
  process.stdout.write(
    `\nDemo at http://localhost:5273, sign in as ${email}\n${say('Assistant', runner.isConnected)}\n${say('Voice', voice.isConnected)}\n\n`,
  );
}
