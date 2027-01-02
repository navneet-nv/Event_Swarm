import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { scrub } from '@elswarm/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJobSender } from '../src/jobs/job-sender.ts';
import { createProcessors } from '../src/jobs/processors.ts';
import { startWorkers } from '../src/jobs/workers.ts';
import { createLogger } from '../src/lib/logger.ts';
import { createReports } from '../src/lib/reports.ts';
import { safePath } from '../src/lib/safe-path.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { as, makeProposal, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';
import { useTestRedis } from './helpers/test-redis.ts';
import { noPhone, testLinks } from './helpers/links.ts';

useTestDb();
const { redis, prefix } = useTestRedis();
type Line = Record<string, unknown> & { msg: string };
let text = '';
const logger = createLogger(
  { NODE_ENV: 'test', LOG_LEVEL: 'debug' },
  new Writable({
    write(part: Buffer, _encoding, done) {
      text += part.toString();
      done();
    },
  }),
);
const lines = () =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Line);
const jobs = createJobSender({ connection: redis, logger, prefix: `${prefix}:jobs` });
const app = testApp({}, { logger, jobs });
let world: World;
beforeEach(async () => {
  world = await makeWorld(testApp(), 'asha');
  text = '';
});
afterAll(() => jobs.close());

describe('taking personal data out of a text', () => {
  it.each([
    ['Write to asha.verma+x@example.co.in now', 'Write to [email] now'],
    ['आशा@उदाहरण.भारत', '[email]'],
    ['+91 98765 43210', '[phone]'],
    ['call 098765-43210 or (022) 2345 6789.', 'call [phone] or [phone].'],
    ['9876543210', '[phone]'],
    ['E11000 duplicate key dup key: { email: "a@b.test", name: "Asha" }', 'E11000 duplicate key dup key: [value]'],
    ['mongodb://user:pass@host/db failed', 'mongodb://[secret]@host/db failed'],
    ['Authorization: Bearer abcdefghijkl', 'Authorization: [secret]'],
    [`els_${'a'.repeat(24)}_secret-key`, '[secret]'],
    ['sk-proj-abcdefgh12345678', '[secret]'],
    // And nothing else
    ['2035-03-01 09:30 to 10:30, room 12, 300 seats', '2035-03-01 09:30 to 10:30, room 12, 300 seats'],
    ['6b38246433024ae192ae26e4', '6b38246433024ae192ae26e4'],
    ['550e8400-e29b-41d4-a716-446655440000', '550e8400-e29b-41d4-a716-446655440000'],
  ])('%s', (given, expected) => {
    expect(scrub(given)).toBe(expected);
  }); // prettier-ignore

  it('leaves no permission in an address', () => {
    expect(safePath('/api/v1/uploads/abc.def?x=1')).toBe('/api/v1/uploads/[secret]');
    expect(safePath('/api/v1/voice/abc.def')).toBe('/api/v1/voice/[secret]');
    expect(safePath('/api/v1/calendar/abc.ics')).toBe('/api/v1/calendar/[secret]');
    expect(safePath('/api/v1/orgs/1/people?q=asha')).toBe('/api/v1/orgs/1/people');
  });
});

describe('the log', () => {
  it('has no name, address, number, text or permission in it, whatever somebody does', async () => {
    const { call } = as(app, 'asha');
    const org = `/orgs/${world.org.id}`;
    const SECRET = [
      'Priya Secretname',
      'priya@private.example',
      '98765',
      'Hidden title',
      'top secret words',
    ];
    const person = { name: SECRET[0], email: SECRET[1], phone: '+91 98765 43210' };
    await call('post', `${org}/people`, person);
    // Twice, which ends in an error of the database that has the address in it
    await call('post', `${org}/people`, person);
    await call('get', `${org}/people?q=priya@private.example`);
    await call('post', `${world.base}/sessions`, { title: SECRET[3], startsAt: 'x' });
    await call('post', `${world.base}/runs`, { text: SECRET[4] });
    const file = await call('post', `${org}/files`, { name: `${SECRET[0]}.csv`, size: 3 });
    const { upload } = file.body as { upload: { path: string } };
    await call('put', upload.path, {});
    await call('get', '/nowhere/priya@private.example');
    // Something unexpected whose message quotes what was typed
    vi.spyOn(PersonModel, 'find').mockImplementationOnce(() => {
      throw new Error(`cannot search for ${SECRET[1]} at mongodb://root:pw@host`);
    });
    expect((await call('get', `${org}/people`)).status).toBe(500);

    expect(lines().length).toBeGreaterThan(8);
    for (const secret of [...SECRET, upload.path, 'root:pw', 'x-test-user']) {
      expect(text, secret).not.toContain(secret);
    }
    expect(text).toContain('cannot search for [email]');
  });

  it('follows a click from the request to the job that does the work', async () => {
    const proposal = await makeProposal(world);
    const workers = startWorkers({
      connection: redis,
      logger,
      prefix: `${prefix}:jobs`,
      processors: createProcessors({
        jobs,
        logger,
        email: null,
        files: createDatabaseStorage(),
        scan: null,
        links: testLinks,
        ...noPhone,
      }),
      onFailed: () => Promise.resolve(),
    });
    const res = await as(app, 'asha').call(
      'post',
      `/orgs/${world.org.id}/proposals/${proposal.id}/approve`,
      { hash: proposal.hash },
    );
    const requestId = res.headers['x-request-id'] as string;
    try {
      await vi.waitFor(() => expect(lines().map(({ msg }) => msg)).toContain('job finished'), {
        timeout: 5000,
      });
    } finally {
      await workers.close();
    }
    const found = lines().filter((line) => line['requestId'] === requestId);
    // A worker can be quicker than the rest of the answer, so the first two come in any order
    expect(found.map(({ msg }) => msg).toSorted()).toEqual([
      'job finished',
      'job started',
      'request completed',
    ]);
    expect(found.find(({ msg }) => msg === 'request completed')).toMatchObject({
      organizationId: world.org.id,
      userId: world.userId,
      responseTime: expect.any(Number) as number,
    });
  });
});

it('an error report says where, and nothing about whom', async () => {
  const bodies: string[] = [];
  const service = createServer((req, res) => {
    let body = '';
    req.on('data', (part: Buffer) => (body += part.toString()));
    req.on('end', () => {
      bodies.push(body);
      res.writeHead(200).end('{}');
    });
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const { port } = service.address() as AddressInfo;
  const reports = createReports({
    SENTRY_DSN: `http://key@127.0.0.1:${port}/1`,
    APP_ENV: 'staging',
  });
  try {
    const nowhere = new Writable({ write: (_part, _encoding, done) => done() });
    const noisy = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'error' }, nowhere, reports.report);
    const error = new Error('cannot save priya@private.example, +91 98765 43210');
    Object.assign(error, { keyValue: { email: 'priya@private.example' } });
    noisy.error({ err: error, organizationId: 'o' }, 'job failed');
    await reports.close();
  } finally {
    service.close();
  }
  const sent = bodies.join('\n');
  expect(sent).toContain('cannot save [email], [phone]');
  expect(sent).toContain('logs.test.ts');
  expect(sent).toContain('"environment":"staging"');
  expect(sent).not.toMatch(/priya|98765|LAPTOP/);
});
