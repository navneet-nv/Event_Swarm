import type { FailedJob, Proposal } from '@elswarm/shared';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepHouse } from '../src/jobs/housekeeping.ts';
import { createJobSender } from '../src/jobs/job-sender.ts';
import { createProcessors } from '../src/jobs/processors.ts';
import { startWorkers, type Processors, type Workers } from '../src/jobs/workers.ts';
import { conflict } from '../src/lib/errors.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { createLogger } from '../src/lib/logger.ts';
import { ProposalModel } from '../src/modules/approvals/proposal.model.ts';
import { noteFailedJob } from '../src/modules/jobs/failed-job.service.ts';
import { at, join, makeProposal, makeWorld, moveKeynote, as, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';
import { useTestRedis } from './helpers/test-redis.ts';
import { noPhone, testLinks } from './helpers/links.ts';

useTestDb();
const { redis, prefix } = useTestRedis();
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const jobs = createJobSender({ connection: redis, logger, prefix: `${prefix}:jobs` });
const app = testApp({}, { jobs });
const real = createProcessors({
  jobs,
  logger,
  email: null,
  files: createDatabaseStorage(),
  scan: null,
  links: testLinks,
  ...noPhone,
});
let workers: Workers | null = null;
const start = (changes: Partial<Processors> = {}) => {
  workers = startWorkers({
    connection: redis,
    logger,
    prefix: `${prefix}:jobs`,
    processors: { ...real, ...changes },
    onFailed: noteFailedJob,
    times: { retryDelay: () => 10 },
  });
};
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});
afterEach(async () => {
  await workers?.close();
  workers = null;
});
afterAll(() => jobs.close());

const orgPath = () => `/orgs/${world.org.id}`;
const read = async ({ id }: Proposal) =>
  (await world.call('get', `${orgPath()}/proposals/${id}`)).body as Proposal;
const approve = async (proposal: Proposal) => {
  const path = `${orgPath()}/proposals/${proposal.id}/approve`;
  expect((await world.call('post', path, { hash: proposal.hash })).status).toBe(200);
};
const failed = async () =>
  ((await world.call('get', `${orgPath()}/failed-jobs`)).body as { data: FailedJob[] }).data;
const soon = <T>(check: () => Promise<T>) => vi.waitFor(check, { timeout: 8000, interval: 50 });

describe('a worker', () => {
  it('carries out what a person approved, without anybody asking again', async () => {
    start();
    const proposal = await makeProposal(world);
    await approve(proposal);
    await soon(async () => expect((await read(proposal)).status).toBe('done'));
    const session = await world.call('get', `${world.base}/sessions/${world.session.id}`);
    const startsAt = new Date(at('10:00', '11:00').startsAt).toISOString();
    expect(session.body).toMatchObject({ startsAt });
  });

  it('does one piece of work once, however often it is asked for', async () => {
    const carryOut = vi.fn(() => Promise.resolve());
    const data = { organizationId: world.org.id, proposalId: 'a'.repeat(24) };
    for (let n = 0; n < 5; n += 1) await jobs.add('proposal.carry-out', data);
    start({ 'proposal.carry-out': carryOut });
    await jobs.add('proposal.carry-out', { ...data, proposalId: 'b'.repeat(24) });
    await soon(() => Promise.resolve(expect(carryOut).toHaveBeenCalledTimes(2)));
    await jobs.add('proposal.carry-out', data);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(carryOut).toHaveBeenCalledTimes(2);
  });

  it('tries again, and an owner sees what never worked and can start it again', async () => {
    let isBroken = true;
    const carryOut = vi.fn(async (data: { organizationId: string; proposalId: string }) => {
      if (isBroken) throw new Error('connect ECONNREFUSED 10.0.0.7:27017');
      await real['proposal.carry-out'](data);
    });
    start({ 'proposal.carry-out': carryOut });
    const proposal = await makeProposal(world);
    await approve(proposal);
    await soon(async () => expect(await failed()).toHaveLength(1));
    expect(carryOut).toHaveBeenCalledTimes(3);
    const [job] = await failed();
    // Our addresses are nobody's business
    expect(job).toMatchObject({
      label: 'Carry out an approved action',
      problem: 'Something broke on our side.',
    });

    isBroken = false;
    const path = `${orgPath()}/failed-jobs/${job?.id ?? ''}/retry`;
    await join(app, world, 'ben', 'admin');
    expect((await as(app, 'ben').call('post', path)).status).toBe(403);
    expect((await world.call('post', path)).status).toBe(204);
    await soon(async () => expect((await read(proposal)).status).toBe('done'));
    expect(await failed()).toEqual([]);
    expect((await world.call('post', path)).status).toBe(404);
  });

  it('tells the owner in our own words when we know the reason', async () => {
    start({ 'proposal.carry-out': () => Promise.reject(conflict('x', 'The hall is closed.')) });
    await approve(await makeProposal(world));
    await soon(async () => expect((await failed())[0]?.problem).toBe('The hall is closed.'));
  });

  it('finishes what it began before it stops', async () => {
    let isDone = false;
    start({
      'proposal.carry-out': async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        isDone = true;
      },
    });
    await jobs.add('proposal.carry-out', {
      organizationId: world.org.id,
      proposalId: 'c'.repeat(24),
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(isDone).toBe(false);
    await workers?.close();
    expect(isDone).toBe(true);
  });
});

it('a click still works when the queue is away', async () => {
  const proposal = await makeProposal(world);
  const broken = new Redis('redis://localhost:1', {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  broken.on('error', () => undefined);
  const noQueue = createJobSender({ connection: broken, logger, prefix: `${prefix}:jobs` });
  const other = as(testApp({}, { jobs: noQueue }), 'asha');
  const path = `${orgPath()}/proposals/${proposal.id}/approve`;
  const res = await other.call('post', path, { hash: proposal.hash });
  expect(res.body).toMatchObject({ status: 'approved' });
  broken.disconnect();
});

describe('housekeeping', () => {
  it('brings back an approved action that the queue has lost', async () => {
    const proposal = await makeProposal(world);
    await approve(proposal);
    // The job is gone, as after a restart of Redis without a disk
    await redis.del(...(await redis.keys(`${prefix}:jobs:*`)));
    const add = vi.spyOn(jobs, 'add');
    await keepHouse({ jobs, hasEmail: false, payments: null, logger });
    expect(add, 'too early').not.toHaveBeenCalled();
    await ProposalModel.collection.updateMany(
      {},
      { $set: { createdAt: new Date(Date.now() - 61_000) } },
    );
    await keepHouse({ jobs, hasEmail: false, payments: null, logger });
    add.mockRestore();
    start();
    await soon(async () => expect((await read(proposal)).status).toBe('done'));
  });

  it('closes proposals whose time is over', async () => {
    const old = await makeProposal(world);
    await ProposalModel.collection.updateMany({}, { $set: { expiresAt: new Date(0) } });
    const fresh = await world.make<Proposal>(`${orgPath()}/proposals`, moveKeynote(world));
    await keepHouse({ jobs, hasEmail: false, payments: null, logger });
    const saved = await ProposalModel.find({ organizationId: world.org.id }).sort({ _id: 1 });
    expect(saved.map(({ id, status }) => [id, status])).toEqual([
      [old.id, 'expired'],
      [fresh.id, 'pending'],
    ]);
  });
});
