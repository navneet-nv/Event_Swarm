import { fork, type ChildProcess } from 'node:child_process';
import mongoose, { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Email, SendResult } from '../src/email/email-sender.ts';
import { createJobSender, type JobSender } from '../src/jobs/job-sender.ts';
import { createProcessors } from '../src/jobs/processors.ts';
import { startWorkers, type Workers } from '../src/jobs/workers.ts';
import { inTransaction } from '../src/lib/db.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { createLogger } from '../src/lib/logger.ts';
import { CampaignModel, DeliveryModel } from '../src/modules/messages/campaign.models.ts';
import * as campaigns from '../src/modules/messages/campaign.repo.ts';
import { createCampaign } from '../src/modules/messages/campaign.service.ts';
import { createCampaignJob } from '../src/modules/messages/send-campaign.ts';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { makeWorld, type World } from './helpers/api.ts';
import { fakeEmail } from './helpers/fake-email.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';
import { useTestRedis } from './helpers/test-redis.ts';
import { noPhone, testLinks } from './helpers/links.ts';

useTestDb();
const { redis, prefix } = useTestRedis();
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const app = testApp();
let world: World;
let sentKey: string;
// New queues for each test. BullMQ remembers in Redis when it last looked for the jobs of a dead
// worker, so a test before this one would make the kill test wait for half a minute.
let jobPrefix: string;
let jobs: JobSender;
let workers: Workers | null = null;
let child: ChildProcess | null = null;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  const id = new Types.ObjectId().toString();
  sentKey = `${prefix}:sent:${id}`;
  jobPrefix = `${prefix}:jobs:${id}`;
  jobs = createJobSender({ connection: redis, logger, prefix: jobPrefix });
});
afterEach(async () => {
  child?.kill('SIGKILL');
  await workers?.close();
  [child, workers] = [null, null];
  await jobs.close();
});

const org = () => ({ id: world.org.id, role: 'owner' as const, userId: world.userId });
/** Straight into the database: thousands of people one by one would take minutes. */
async function makePeople(count: number, name: string): Promise<string[]> {
  const people = Array.from({ length: count }, (_, n) => ({
    _id: new Types.ObjectId(),
    organizationId: new Types.ObjectId(world.org.id),
    name: `${name} ${n}`,
    email: `${name}-${n}@example.test`,
    searchText: name,
  }));
  await PersonModel.collection.insertMany(people);
  return people.map(({ _id }) => _id.toString());
}
async function begin(personIds: string[]) {
  const message = { eventId: world.event.id, subject: 'News', text: 'Hello', personIds };
  const campaignId = await inTransaction((session) => createCampaign(org(), message, session));
  await jobs.add('campaign.send', { organizationId: world.org.id, campaignId, part: 1 });
  return { organizationId: world.org.id, campaignId };
}
type Scope = Awaited<ReturnType<typeof begin>>;
const isFinished = (scope: Scope, timeout = 10_000) =>
  vi.waitFor(async () => expect((await campaigns.find(scope))?.status).toBe('finished'), {
    timeout,
    interval: 50,
  });
function start(options: Parameters<typeof fakeEmail>[2] = {}, times: { staleMs?: number } = {}) {
  const email = fakeEmail(redis, sentKey, options);
  workers = startWorkers({
    connection: redis,
    logger,
    prefix: jobPrefix,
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
      'campaign.send': createCampaignJob({ jobs, email, links: testLinks, ...times }),
    },
    onFailed: () => Promise.resolve(),
  });
}
const sent = () => redis.lrange(sentKey, 0, -1);

describe('a campaign', () => {
  it('reaches everybody once, in parts', async () => {
    const scope = await begin(await makePeople(120, 'guest'));
    start();
    await isFinished(scope);
    const got = await sent();
    expect(got).toHaveLength(120);
    expect(new Set(got).size).toBe(120);
    expect(await campaigns.count(scope)).toMatchObject({ sent: 120, pending: 0 });
  });

  it('survives a worker that is killed, and nobody gets it twice', async () => {
    const scope = await begin(await makePeople(200, 'guest'));
    const database = mongoose.connection.db?.databaseName ?? '';
    const uri = new URL(inject('mongoUri'));
    uri.pathname = `/${database}`;
    const launch = () =>
      fork(new URL('helpers/killable-worker.ts', import.meta.url), [
        uri.toString(),
        inject('redisUrl'),
        jobPrefix,
        sentKey,
      ]);
    child = launch();
    await vi.waitFor(async () => expect(await redis.llen(sentKey)).toBeGreaterThan(70), {
      timeout: 15_000,
      interval: 5,
    });
    child.kill('SIGKILL');
    await new Promise((resolve) => child?.once('exit', resolve));
    const before = await campaigns.count(scope);
    expect(before.pending, 'it died in the middle').toBeGreaterThan(20);
    expect(before.attempting, 'with emails in its hands').toBeGreaterThan(0);

    child = launch();
    await isFinished(scope, 20_000);
    const got = await sent();
    expect(new Set(got).size, 'nobody got two').toBe(got.length);
    const after = await campaigns.count(scope);
    expect(after.unknown).toBe(before.attempting);
    expect(after.unknown).toBeLessThanOrEqual(5);
    expect(after.sent + after.unknown).toBe(200);
    // Everybody but those few got it for certain
    expect(got.length).toBeGreaterThanOrEqual(after.sent);
  }, 45_000);

  it('does not hold up a small urgent message', async () => {
    // Two of them, because the queue works on two jobs at once
    const big = await begin(await makePeople(10_000, 'guest'));
    const other = await begin(await makePeople(2000, 'helper'));
    start({ perSecond: 400 });
    await vi.waitFor(async () => expect(await redis.llen(sentKey)).toBeGreaterThan(50), {
      timeout: 10_000,
      interval: 20,
    });
    const urgent = await begin(await makePeople(3, 'speaker'));
    const began = Date.now();
    await isFinished(urgent, 5000);
    expect(Date.now() - began).toBeLessThan(3000);
    expect((await campaigns.count(big)).pending).toBeGreaterThan(8000);
    expect((await campaigns.count(other)).pending).toBeGreaterThan(0);
  }, 40_000);

  it('ends at once when somebody presses stop', async () => {
    const scope = await begin(await makePeople(500, 'guest'));
    start({ perSecond: 200 });
    await vi.waitFor(async () => expect(await redis.llen(sentKey)).toBeGreaterThan(20));
    await world.call('post', `/orgs/${world.org.id}/actions/stop`);
    const atStop = await redis.llen(sentKey);
    await vi.waitFor(async () => expect((await campaigns.find(scope))?.status).toBe('stopped'));
    const got = await redis.llen(sentKey);
    // At most the ones that were on their way
    expect(got - atStop).toBeLessThanOrEqual(5);
    expect(await campaigns.count(scope)).toMatchObject({
      sent: got,
      cancelled: 500 - got,
      pending: 0,
    });
  });
});

describe('one delivery', () => {
  const answers: Record<string, SendResult | Error> = {
    'guest-1@example.test': { kind: 'refused', reason: 'This address does not exist.' },
    'guest-2@example.test': new Error('socket hang up'),
  };
  const states = async (campaignId: string) => {
    const found = await DeliveryModel.find({ organizationId: world.org.id, campaignId }).sort({
      _id: 1,
    });
    return found.map(({ status, problem }) => [status, problem]);
  };

  it('has its own end, and an unclear one is not tried again', async () => {
    const people = await makePeople(3, 'guest');
    await PersonModel.collection.updateOne({ name: 'guest 0' }, { $set: { email: null } });
    const scope = await begin([...people, world.speaker.id]);
    start({ answer: ({ to }: Email) => answers[to] });
    await isFinished(scope);
    expect((await states(scope.campaignId)).toSorted()).toEqual([
      ['cancelled', 'This person has no email address.'],
      ['failed', 'This address does not exist.'],
      ['sent', null],
      ['unknown', 'We cannot know if it arrived.'],
    ]);
    expect(await sent()).toEqual(['maya-asha@example.test']);
  });

  it('waits when the service asks for it', async () => {
    const scope = await begin(await makePeople(1, 'guest'));
    let isBusy = true;
    start({ answer: () => (isBusy ? { kind: 'later', reason: 'Too fast' } : undefined) });
    await vi.waitFor(async () =>
      expect(await states(scope.campaignId)).toEqual([['pending', 'Too fast']]),
    );
    isBusy = false;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await sent(), 'not before a minute').toEqual([]);
    await DeliveryModel.collection.updateMany({}, { $set: { notBefore: new Date(0) } });
    await jobs.add('campaign.send', { ...scope, part: 99 });
    await isFinished(scope);
    expect(await sent()).toHaveLength(1);
  });
});

it('is refused without people, and with somebody else’s', async () => {
  await expect(begin([])).rejects.toThrow('Nobody would get this message.');
  const other = await makeWorld(app, 'ben');
  await expect(begin([world.speaker.id, other.speaker.id])).rejects.toThrow(/does not exist/);
  expect(await CampaignModel.countDocuments({ organizationId: world.org.id })).toBe(0);
});
