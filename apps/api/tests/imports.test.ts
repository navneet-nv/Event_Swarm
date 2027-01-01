import { monitorEventLoopDelay } from 'node:perf_hooks';
import type {
  AuditEntry,
  CreatedFile,
  Event,
  Import,
  ImportRow,
  Person,
  RowState,
  Session,
} from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFileCheck } from '../src/modules/files/check-file.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { ImportModel, ImportRowModel } from '../src/modules/imports/import.models.ts';
import { createImportJob } from '../src/modules/imports/run-import.ts';
import { PersonModel } from '../src/modules/people/person.model.ts';
import { at, join, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
const storage = createDatabaseStorage();
const work = createImportJob({ storage });
let world: World;
let org: string;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  org = `/orgs/${world.org.id}`;
});

const read = async (id: string) => (await world.call('get', `${org}/imports/${id}`)).body as Import;
/** Does what the worker would do now. */
async function step({ id }: Import): Promise<Import> {
  const doc = await ImportModel.findOne({ organizationId: world.org.id, _id: id });
  await work({ organizationId: world.org.id, importId: id, round: doc?.round ?? 0 });
  return read(id);
}
async function post(path: string, body?: object): Promise<Import> {
  const res = await world.call('post', `${org}/imports${path}`, body);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body as Import;
}
async function upload(content: string, name = 'guests.csv'): Promise<string> {
  const size = Buffer.byteLength(content);
  const { file, upload: link } = await world.make<CreatedFile>(`${org}/files`, { name, size });
  await request(app).put(`/api/v1${link.path}`).type('text/csv').send(content);
  await createFileCheck({ storage, scan: null })({ organizationId: world.org.id, fileId: file.id });
  return file.id;
}
const open = async (content: string, more: object = { kind: 'people' }) =>
  step(await post('', { fileId: await upload(content), ...more }));
const check = async ({ id, columns }: Import, more: object = {}) =>
  step(await post(`/${id}/check`, { columns, ...more }));
const apply = async ({ id }: Import) => step(await post(`/${id}/apply`));
const undo = async ({ id }: Import) => step(await post(`/${id}/undo`));
const rows = async ({ id }: Import, state?: RowState) => {
  const query = state ? `?state=${state}` : '';
  const res = await world.call('get', `${org}/imports/${id}/rows${query}`);
  return (res.body as { data: ImportRow[] }).data;
};
const people = async (q = '') =>
  ((await world.call('get', `${org}/people?limit=200&q=${q}`)).body as { data: Person[] }).data;

const CSV = [
  'Full Name,Mobile,E-mail',
  '"Verma, आशा",+91 98765 43210,Asha.Verma@Example.test',
  'सुनीता देवी,,sunita@example.test',
  '"Rahul ""RK"" Kumar\nTeam lead",,',
].join('\n');

describe('an import of people', () => {
  it('writes nothing before the last step, and then exactly what it showed', async () => {
    const opened = await open(CSV);
    expect(opened).toMatchObject({
      status: 'matching',
      header: ['Full Name', 'Mobile', 'E-mail'],
      columns: { name: 0, phone: 1, email: 2 },
    });
    const checked = await check(opened);
    expect(checked).toMatchObject({ status: 'checked', counts: { new: 3, broken: 0 } });
    expect(await people()).toHaveLength(1);

    const done = await apply(checked);
    expect(done).toMatchObject({ status: 'done', counts: { new: 3 } });
    expect((await people()).slice(1)).toMatchObject([
      { name: 'Verma, आशा', phone: '+91 98765 43210', email: 'asha.verma@example.test' },
      { name: 'सुनीता देवी', phone: null, email: 'sunita@example.test' },
      { name: 'Rahul "RK" Kumar\nTeam lead', phone: null, email: null },
    ]);
    const res = await world.call('get', `${org}/audit?subjectId=${done.id}`);
    expect((res.body as { data: AuditEntry[] }).data[0]).toMatchObject({
      action: 'import.applied',
      details: { new: 3 },
    });
  });

  it('adds nothing when the same file comes again', async () => {
    await apply(await check(await open(CSV)));
    const again = await check(await open(CSV));
    expect(again.counts).toEqual({ new: 0, changed: 0, same: 3, duplicate: 0, broken: 0 });
    expect((await world.call('post', `${org}/imports/${again.id}/apply`)).status).toBe(409);
    expect(await people()).toHaveLength(4);
  });

  it('shows what is new, changed, twice in the file or broken, and why', async () => {
    const text = [
      'name,email,phone',
      'Dr. M. Patel,MAYA-asha@example.test,',
      'Ben,ben@example.test,12',
      'Ben,ben@example',
      ',nobody@example.test',
      'Carol,carol@example.test',
      'Carol again,carol@example.test',
      'Dr. Maya Patel,another-maya@example.test',
    ].join('\n');
    const checked = await check(await open(text));
    expect((await rows(checked)).map(({ state, reason }) => [state, reason])).toEqual([
      ['changed', 'name: “Dr. Maya Patel” becomes “Dr. M. Patel”'],
      ['broken', 'This is not a phone number'],
      ['broken', expect.stringMatching(/email/i)],
      ['broken', 'Give a name'],
      ['new', null],
      ['duplicate', 'The same address as row 5'],
      // The same name is no reason to think that it is the same person
      ['new', null],
    ]);
    expect(await rows(checked, 'duplicate')).toMatchObject([{ number: 6 }]);
    await apply(checked);
    expect((await people()).map(({ name }) => name)).toEqual([
      'Dr. M. Patel',
      'Carol',
      'Dr. Maya Patel',
    ]);
  });

  it('needs a column for the name, and each column once', async () => {
    const opened = await open('a,b\nx,y');
    expect(opened.columns).toEqual({});
    for (const columns of [{}, { email: 0 }, { name: 0, email: 0 }, { name: 2 }, { salary: 0 }]) {
      const res = await world.call('post', `${org}/imports/${opened.id}/check`, { columns });
      expect(res.status, JSON.stringify(columns)).toBe(400);
    }
    expect(await check({ ...opened, columns: { name: 1 } })).toMatchObject({
      status: 'checked',
      counts: { new: 1 },
    });
    // Another look with other columns is possible until it is written
    await check({ ...opened, columns: { name: 0 } });
    const again = await apply(await read(opened.id));
    expect((await people()).at(-1)?.name).toBe('x');
    const late = await world.call('post', `${org}/imports/${again.id}/check`, {
      columns: { name: 1 },
    });
    expect(late.status).toBe(409);
  });

  it('leaves alone what somebody changed between the check and the last step', async () => {
    const text = 'name,email\nMaya,maya-asha@example.test\nBen,ben@example.test';
    const checked = await check(await open(text));
    await world.make(`${org}/people`, { name: 'Real Ben', email: 'ben@example.test' });
    await world.call('patch', `${org}/people/${world.speaker.id}`, { name: 'Prof.', version: 1 });
    const done = await apply(checked);
    expect(done.counts).toMatchObject({ new: 0, changed: 0, broken: 2 });
    expect((await people()).map(({ name }) => name)).toEqual(['Prof.', 'Real Ben']);
    expect((await rows(done)).map(({ reason }) => reason)).toEqual([
      'Somebody changed this person in the meantime',
      'Somebody added this address in the meantime',
    ]);
  });

  it('says what is wrong with a file', async () => {
    expect(await open('name,email\n')).toMatchObject({
      status: 'failed',
      problem: 'There are no rows below the names of the columns.',
    });
  });

  it('of 10,000 rows works, goes on after a crash, and does not hold up the server', async () => {
    const lines = Array.from({ length: 10_000 }, (_, n) => `"Guest, ${n}",guest-${n}@example.test`);
    const delay = monitorEventLoopDelay({ resolution: 5 });
    const rowParts = vi.spyOn(ImportRowModel, 'insertMany');
    delay.enable();
    const checked = await check(await open(`name,email\n${lines.join('\n')}`));
    const started = await post(`/${checked.id}/apply`);
    // The first worker dies in the middle: the database goes away for one of its parts
    const insert = PersonModel.insertMany.bind(PersonModel);
    const peopleParts = vi.spyOn(PersonModel, 'insertMany');
    const flaky = (...args: unknown[]): unknown => {
      if (peopleParts.mock.calls.length === 8) throw new Error('connection lost');
      const inserting: unknown = Reflect.apply(insert, PersonModel, args);
      return inserting;
    };
    peopleParts.mockImplementation(flaky as never);
    await expect(step(started)).rejects.toThrow('connection lost');
    const half = await PersonModel.countDocuments({ organizationId: world.org.id });
    expect(half).toBe(7 * 200 + 1);
    const done = await step(started);
    delay.disable();
    expect(done).toMatchObject({ status: 'done', counts: { new: 10_000 } });
    expect(await PersonModel.countDocuments({ organizationId: world.org.id })).toBe(10_001);
    // Everybody else has to wait while one part is written, so no part may be large
    const calls = [...rowParts.mock.calls, ...peopleParts.mock.calls] as unknown as [object[]][];
    expect(Math.max(...calls.map(([part]) => part.length))).toBe(200);
    expect(delay.max / 1e6, 'longest wait in milliseconds').toBeLessThan(1000);
    vi.restoreAllMocks();
  }, 60_000);
});

describe('an undo', () => {
  it('takes back what nobody has used or changed', async () => {
    const text = [
      'name,email',
      'M. Patel,maya-asha@example.test',
      'Ben,ben@example.test',
      'Carol,carol@example.test',
      'Dora,dora@example.test',
    ].join('\n');
    const done = await apply(await check(await open(text)));
    expect(done.undoUntil).not.toBeNull();
    const [ben, carol] = [(await people('ben@'))[0], (await people('carol@'))[0]];
    await world.make(`${world.base}/sessions`, {
      title: 'Panel',
      people: [{ personId: ben?.id, part: 'judge' }],
      ...at('15:00', '16:00'),
    });
    await world.call('patch', `${org}/people/${carol?.id ?? ''}`, { phone: '123456', version: 1 });

    expect(await undo(done)).toMatchObject({ status: 'undone', kept: 2, undoUntil: null });
    expect((await people()).map(({ name }) => name)).toEqual(['Dr. Maya Patel', 'Ben', 'Carol']);
    expect((await world.call('post', `${org}/imports/${done.id}/undo`)).status).toBe(409);
  });

  it('is possible for a day', async () => {
    const done = await apply(await check(await open(CSV)));
    const doneAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await ImportModel.updateOne({ organizationId: world.org.id, _id: done.id }, { doneAt });
    expect((await read(done.id)).undoUntil).toBeNull();
    expect((await world.call('post', `${org}/imports/${done.id}/undo`)).status).toBe(409);
    expect(await people()).toHaveLength(4);
  });
});

describe('an import of a schedule', () => {
  const schedule = () => ({ kind: 'schedule', eventId: world.event.id });
  const sessions = async () =>
    ((await world.call('get', `${world.base}/sessions`)).body as { data: Session[] }).data;
  const version = async () => ((await world.call('get', world.base)).body as Event).scheduleVersion;
  const HEADER = 'Date,Start time,End time,Session,Venue,Speaker';

  it('makes drafts in the time zone of the event, as one change that can be undone', async () => {
    const text = [
      HEADER,
      'Day 1,11:00,12:00,Git workshop,hall a,Dr. maya patel',
      '02/03/2035,2 pm,3:30 pm,"Ideas, and how",,maya-asha@example.test',
    ].join('\n');
    const opened = await open(text, schedule());
    expect(opened.columns).toEqual({ day: 0, start: 1, end: 2, title: 3, room: 4, people: 5 });
    const done = await apply(await check(opened));
    expect(done).toMatchObject({ status: 'done', counts: { new: 2, broken: 0 } });
    const person = [{ personId: world.speaker.id, name: 'Dr. Maya Patel', part: 'speaker' }];
    expect((await sessions()).slice(1)).toMatchObject([
      {
        title: 'Git workshop',
        status: 'draft',
        roomId: world.room.id,
        people: person,
        startsAt: '2035-03-01T05:30:00.000Z',
      },
      {
        title: 'Ideas, and how',
        roomId: null,
        people: person,
        startsAt: '2035-03-02T08:30:00.000Z',
        endsAt: '2035-03-02T10:00:00.000Z',
      },
    ]);
    expect(await version()).toBe(2);
    expect((await check(await open(text, schedule()))).counts).toMatchObject({ new: 0, same: 2 });

    expect((await undo(done)).status).toBe('undone');
    expect((await sessions()).map(({ title }) => title)).toEqual(['Opening keynote']);
  });

  it('explains every row that it cannot read', async () => {
    await world.make(`${org}/people`, { name: 'Dr. Maya Patel' });
    const text = [
      HEADER,
      'soon,11:00,12:00,A,,',
      '05/03/2035,11:00,12:00,A,,',
      'Day 1,eleven,12:00,A,,',
      'Day 1,11:00,,A,,',
      'Day 1,11:00,10:00,A,,',
      'Day 1,11:00,12:00,,,',
      'Day 1,11:00,12:00,A,Hall Z,',
      'Day 1,11:00,12:00,A,,Nobody',
      'Day 1,11:00,12:00,A,,Dr. Maya Patel',
      'Day 1,11:00,12:00,A,,',
      'Day 1,11:00,13:00,a,,',
    ].join('\n');
    const checked = await check(await open(text, schedule()));
    expect((await rows(checked)).map(({ reason }) => reason)).toEqual([
      '“soon” is not a day',
      '2035-03-05 is not a day of this event',
      '“eleven” is not a time. Write it like 09:00',
      '“” is not a time. Write it like 09:00',
      'It ends before it starts',
      'Give it a name',
      'There is no room “Hall Z”. Add it first',
      'There is no person “Nobody”. Add them first',
      '2 people are called “Dr. Maya Patel”. Use the address',
      null,
      'The same title and time as row 10',
    ]);
  });

  it('cannot be undone over a later change', async () => {
    const done = await apply(await check(await open(`${HEADER}\nDay 1,11:00,12:00,A,,`, schedule()))); // prettier-ignore
    await world.make(`${world.base}/sessions`, { title: 'Later', ...at('15:00', '16:00') });
    expect(await undo(done)).toMatchObject({
      status: 'done',
      problem: 'The schedule has changed since this import. Use its history to go back.',
    });
    expect(await sessions()).toHaveLength(3);
  });
});

it('does nothing for somebody who has left in the meantime', async () => {
  await join(app, world, 'ben', 'owner');
  const checked = await check(await open(CSV));
  await post(`/${checked.id}/apply`);
  await world.call('delete', `${org}/members/${world.userId}`);
  const doc = await ImportModel.findOne({ organizationId: world.org.id });
  await work({ organizationId: world.org.id, importId: checked.id, round: doc?.round ?? 0 });
  const after = await ImportModel.findOne({ organizationId: world.org.id });
  expect(after).toMatchObject({ status: 'checked', problem: 'The person who asked for this has left.' }); // prettier-ignore
  expect(await PersonModel.countDocuments({ organizationId: world.org.id })).toBe(1);
});
