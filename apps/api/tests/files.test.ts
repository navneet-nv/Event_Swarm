import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http';
import { createServer, type AddressInfo, type Server } from 'node:net';
import type { CreatedFile, FileLink, StoredFile } from '@elswarm/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/lib/logger.ts';
import { keepHouse } from '../src/jobs/housekeeping.ts';
import { createHttpServer } from '../src/lib/http-server.ts';
import { signLink } from '../src/lib/signed-link.ts';
import { runInThread, ThreadLimitError } from '../src/lib/thread.ts';
import { createFileCheck } from '../src/modules/files/check-file.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { FileModel } from '../src/modules/files/file.model.ts';
import { createClamScanner, type VirusScanner } from '../src/modules/files/virus-scanner.ts';
import { makeWorld, type World } from './helpers/api.ts';
import { noJobs, testApp, validEnv } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';
import { makeZip } from './helpers/zip.ts';

useTestDb();
const storage = createDatabaseStorage();
const asked: unknown[] = [];
const jobs = {
  ...noJobs,
  addOrLater: (name: string, data: object) => {
    asked.push({ name, ...data });
    return Promise.resolve();
  },
};
const app = testApp({}, { jobs, files: storage });
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  asked.length = 0;
});

const path = (rest = '') => `/orgs/${world.org.id}/files${rest}`;
const announce = (name: string, size: number) => world.make<CreatedFile>(path(), { name, size });
const put = (link: FileLink, content: Buffer | string) =>
  request(app).put(`/api/v1${link.path}`).type('application/octet-stream').send(content);
const check = (fileId: string, scan: VirusScanner | null = null) =>
  createFileCheck({ storage, scan })({ organizationId: world.org.id, fileId });
const read = async (id: string) => (await world.call('get', path(`/${id}`))).body as StoredFile;
/** Sends a file and waits for the verdict. */
async function send(name: string, content: Buffer | string, scan?: VirusScanner) {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  const { file, upload } = await announce(name, bytes.length);
  expect((await put(upload, bytes)).status).toBe(204);
  await check(file.id, scan);
  return read(file.id);
}
/** With a real connection, to see what a browser sees: the reason, or only that we hung up. */
async function overTheNetwork(link: FileLink, content: Buffer, headers: OutgoingHttpHeaders) {
  const server = createHttpServer(app).listen(0);
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise((resolve, reject) => {
      const options = { port, method: 'PUT', path: `/api/v1${link.path}`, headers };
      const req = httpRequest(options, (res) => {
        let text = '';
        res.on('data', (part: Buffer) => (text += part.toString()));
        res.on('end', () => resolve(JSON.parse(text)));
      });
      req.on('error', reject);
      for (let at = 0; at < content.length; at += 100_000) {
        req.write(content.subarray(at, at + 100_000));
      }
      req.end();
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const contents = () => mongoose.connection.db?.collection('file_contents.chunks').countDocuments();
afterEach(async () => {
  await mongoose.connection.db?.collection('file_contents.files').deleteMany({});
  await mongoose.connection.db?.collection('file_contents.chunks').deleteMany({});
});

const CSV = 'name,email\nआशा वर्मा,asha@example.test\n';
const WORKBOOK = { '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<workbook/>' };

describe('a file', () => {
  it('goes to its own address, is checked, and can be downloaded', async () => {
    const { file, upload } = await announce('Gäste आशा.csv', Buffer.byteLength(CSV));
    expect(file).toMatchObject({ status: 'waiting', type: 'csv', problem: null });
    expect((await put(upload, CSV)).status).toBe(204);
    expect(asked).toEqual([{ name: 'file.check', organizationId: world.org.id, fileId: file.id }]);
    // Not before the check
    expect((await world.call('post', path(`/${file.id}/link`))).status).toBe(409);
    await check(file.id);
    expect(await read(file.id)).toMatchObject({ status: 'ready', isScanned: false });

    const link = (await world.call('post', path(`/${file.id}/link`))).body as FileLink;
    const res = await request(app).get(`/api/v1${link.path}`).buffer();
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body as Buffer).toString()).toBe(CSV);
    expect(res.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-disposition': expect.stringMatching(/^attachment; /) as string,
      'x-content-type-options': 'nosniff',
    });
    // Its name leads nowhere
    const saved = await FileModel.findOne({ organizationId: world.org.id });
    expect(saved?.storageKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ['a program called .csv', 'guests.csv', Buffer.from('MZ\x90\x00\x03\x00'), 'This is not a CSV file, but a program.'],
    ['a program for Linux', 'guests.csv', Buffer.from('\x7fELF\x02\x01'), 'This is not a CSV file, but a program.'],
    ['a zip file called .csv', 'guests.csv', makeZip(WORKBOOK), 'This is not a CSV file, but a zip file.'],
    ['letters that cannot be read', 'guests.csv', Buffer.from('name\nJos\xe9', 'latin1'), 'The letters in this file cannot be read. In Excel, save it as “CSV UTF-8”.'],
    ['text called .xlsx', 'guests.xlsx', Buffer.from(CSV), 'This is not an Excel file.'],
    ['another zip called .xlsx', 'guests.xlsx', makeZip({ 'a.txt': 'x' }), 'This is a zip file, not an Excel file.'],
    ['an Excel file with macros', 'guests.xlsx', makeZip({ ...WORKBOOK, 'xl/vbaProject.bin': 'x' }), 'This Excel file has macros. Save it as .xlsx without them.'],
    ['half an Excel file', 'guests.xlsx', makeZip({ ...WORKBOOK, 'xl/a.xml': 'x'.repeat(999) }).subarray(0, 150), 'This file is damaged. Save it again and try once more.'],
    ['a web page called .pdf', 'plan.pdf', Buffer.from('<html><script>'), 'This is not a PDF file.'],
  ])('is refused when it is %s', async (_label, name, content, problem) => {
    expect(await send(name, content)).toMatchObject({ status: 'refused', problem });
    expect(await contents(), 'its content is gone').toBe(0);
  }); // prettier-ignore

  it('is refused when it would fill the memory, also when it lies about its size', async () => {
    const zeros = Buffer.alloc(60 * 1024 * 1024);
    const bomb = makeZip({ ...WORKBOOK, 'xl/a.xml': zeros, 'xl/b.xml': zeros }, { unpacked: 10 });
    expect(bomb.length).toBeLessThan(200_000);
    expect(await send('guests.xlsx', bomb)).toMatchObject({
      status: 'refused',
      problem: 'This file becomes far too large when it is unpacked.',
    });
  });

  it('of 200 MB is refused before anything is sent, and when it was announced as small', async () => {
    const res = await world.call('post', path(), { name: 'guests.csv', size: 200 * 1024 * 1024 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('This file is larger than 10 MB');

    const { file, upload } = await announce('guests.csv', 1_000_000);
    const big = Buffer.alloc(3_000_000, 'a');
    // With its length, and without saying how much will come
    for (const headers of [{ 'Content-Length': big.length }, {}]) {
      expect(await overTheNetwork(upload, big, headers)).toMatchObject({
        status: 413,
        detail: 'This file is larger than it was announced, so we stopped reading it.',
      });
    }
    expect(await contents()).toBe(0);
    expect((await read(file.id)).status).toBe('waiting');
  });

  it('has to arrive whole, and once', async () => {
    const { file, upload } = await announce('guests.csv', 10);
    expect((await put(upload, 'a,b')).body).toMatchObject({ status: 400 });
    const answers = await Promise.all(Array.from({ length: 6 }, () => put(upload, '0123456789')));
    expect(answers.map(({ status }) => status).toSorted()).toEqual([204, 409, 409, 409, 409, 409]);
    expect(await contents()).toBe(1);
    await world.call('delete', path(`/${file.id}`));
    expect(await contents()).toBe(0);
  });
});

describe('a link', () => {
  it('works only as it was made', async () => {
    const { file, upload } = await announce('guests.csv', 3);
    const ids = { organizationId: world.org.id, fileId: file.id };
    const secret = validEnv.LINK_SECRET;
    const soon = Date.now() + 60_000;
    const [text = '', signature = ''] = upload.path.slice('/uploads/'.length).split('.');
    const forged = { act: 'upload', until: soon, content: { ...ids, fileId: 'a'.repeat(24) } };
    const other = Buffer.from(JSON.stringify(forged)).toString('base64url');
    const bad = {
      'too old': signLink(secret, 'upload', ids, Date.now() - 1),
      'for downloading': signLink(secret, 'download', ids, soon),
      'from somebody else': signLink('x'.repeat(40), 'upload', ids, soon),
      'for another file': `${other}.${signature}`,
      'without a signature': text,
      nonsense: 'nonsense',
    };
    for (const [label, token] of Object.entries(bad)) {
      const res = await put({ ...upload, path: `/uploads/${token}` }, 'a,b');
      expect(res.status, label).toBe(403);
    }
    expect((await put(upload, 'a,b')).status).toBe(204);
  });

  it('for downloading does not open a file that was refused', async () => {
    const { id } = await send('guests.csv', 'MZ');
    const ids = { organizationId: world.org.id, fileId: id };
    const token = signLink(validEnv.LINK_SECRET, 'download', ids, Date.now() + 60_000);
    expect((await request(app).get(`/api/v1/downloads/${token}`)).status).toBe(404);
  });
});

describe('the virus scanner', () => {
  let clamd: Server | null = null;
  afterEach(() => clamd?.close());
  /** Speaks like clamd, and finds a virus in every file with the word EICAR. */
  async function startClamd(reply?: string): Promise<VirusScanner> {
    clamd = createServer((socket) => {
      let got = Buffer.alloc(0);
      socket.on('data', (part: Buffer) => {
        got = Buffer.concat([got, part]);
        if (!got.subarray(-4).equals(Buffer.alloc(4))) return;
        const isBad = got.includes('EICAR') && got.subarray(0, 10).toString() === 'zINSTREAM\0';
        socket.end(reply ?? `stream: ${isBad ? 'Eicar-Test-Signature FOUND' : 'OK'}\0`);
      });
    });
    await new Promise<void>((resolve) => clamd?.listen(0, '127.0.0.1', resolve));
    const { port } = clamd.address() as AddressInfo;
    return createClamScanner({ host: '127.0.0.1', port });
  }

  it('keeps a file with a virus away', async () => {
    const scan = await startClamd();
    expect(await send('a.csv', CSV, scan)).toMatchObject({ status: 'ready', isScanned: true });
    const bad = await send('b.csv', `${'x,'.repeat(100_000)}EICAR`, scan);
    expect(bad).toMatchObject({ status: 'refused', problem: 'This file has a virus.' });
  });

  it('leaves the file closed when it cannot tell', async () => {
    const scan = await startClamd('INSTREAM size limit exceeded. ERROR\0');
    await expect(send('a.csv', CSV, scan)).rejects.toThrow(/ClamAV said/);
    const { data } = (await world.call('get', path())).body as { data: StoredFile[] };
    expect(data[0]?.status).toBe('checking');
  });
});

it('work in a thread is ended when it takes too long', async () => {
  const input = { type: 'csv', content: Buffer.from(CSV) };
  const inspect = (timeoutMs: number) =>
    runInThread('inspect-file', input, { timeoutMs, memoryMb: 64 });
  await expect(inspect(1)).rejects.toThrow(ThreadLimitError);
  await expect(inspect(20_000)).resolves.toEqual({ problem: null });
});

it('housekeeping forgets what never arrived, and asks again for a check', async () => {
  const late = await announce('late.csv', 3);
  const stuck = await announce('stuck.csv', 3);
  await put(stuck.upload, 'a,b');
  const age = (ms: number) =>
    FileModel.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - ms) } });
  const added: unknown[] = [];
  const queue = {
    addOrLater: () => Promise.resolve(),
    add: (name: string, data: object) => {
      added.push({ name, ...data });
      return Promise.resolve();
    },
  };
  await keepHouse({
    jobs: queue,
    hasEmail: false,
    payments: null,
    logger: createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
  });
  expect(added).toEqual([]);
  await age(11 * 60_000);
  await keepHouse({
    jobs: queue,
    hasEmail: false,
    payments: null,
    logger: createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
  });
  expect(added).toMatchObject([{ name: 'file.check', fileId: stuck.file.id }]);
  expect((await world.call('get', path(`/${late.file.id}`))).status).toBe(404);
});
