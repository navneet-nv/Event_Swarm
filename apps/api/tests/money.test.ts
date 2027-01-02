import type {
  Budget,
  BudgetLine,
  CreatedFile,
  CreateExpense,
  Expense,
  FileLink,
  ReceiptGuess,
  Run,
  Sponsor,
  SponsorPage,
} from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { amountsIn, correctionOf } from '../src/agents/amounts.ts';
import { createRunner } from '../src/agents/runner.ts';
import { createLogger } from '../src/lib/logger.ts';
import { createFileCheck } from '../src/modules/files/check-file.ts';
import { createDatabaseStorage } from '../src/modules/files/file-storage.ts';
import { ExpenseModel } from '../src/modules/money/money.models.ts';
import { paiseOf } from '../src/modules/money/receipt.ts';
import {
  PaymentModel,
  RefundModel,
  type PaymentDoc,
  type RefundDoc,
} from '../src/modules/payments/payment.models.ts';
import { UsageModel } from '../src/modules/runs/run.models.ts';
import { addressOf, as, join, makeWorld, type World } from './helpers/api.ts';
import { scripted } from './helpers/fake-model.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

describe('an amount', () => {
  it.each([
    ['₹1,23,456.50', 12_345_650],
    ['Rs. 500/-', 50_000],
    ['1200', 120_000],
    ['INR 99.5', 9950],
    ['12,34', null],
    ['1.234,00', null],
    ['-500', null],
    ['about 500', null],
    ['0', null],
    [null, null],
  ])('printed as %s is %s paise', (printed, paise) => {
    expect(paiseOf(printed)).toBe(paise);
  });

  it('is found in what somebody says', () => {
    expect(amountsIn('₹1,200 for food, Rs 50.50 for tape and 2 lakh rupees in all')).toEqual([
      120_000, 5050, 20_000_000,
    ]);
    expect(amountsIn('कुल 500 रुपये')).toEqual([50_000]);
    expect(amountsIn('Hall 4 has 300 seats at 09:30')).toEqual([]);
  });

  it('that was made up is corrected, and a right one is left alone', () => {
    const figures = { paise: new Set([120_000]), lines: ['Food: left ₹1,200'] };
    expect(correctionOf('You have ₹1,200 left.', figures, [])).toBeNull();
    expect(correctionOf('You have ₹1,300 left.', figures, [])).toContain('Food: left ₹1,200');
    // Somebody asked about it themselves
    expect(correctionOf('₹1,300 would be too much.', figures, ['Can I spend ₹1,300?'])).toBeNull();
    expect(correctionOf('You have ₹5 left.', { paise: new Set(), lines: [] }, [])).toMatch(/not looked/); // prettier-ignore
  });
});

describe('the money of an event', () => {
  useTestDb();
  const storage = createDatabaseStorage();
  const app = testApp({}, { files: storage });
  let world: World;
  let food: BudgetLine;
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
    food = await addLine('Food', 100_000);
  });
  const addLine = (name: string, plannedPaise: number) =>
    world.make<BudgetLine>(`${world.base}/budget/lines`, { name, plannedPaise });
  const ask = (amountPaise: number, more: Partial<CreateExpense> = {}) =>
    world.make<Expense>(`${world.base}/expenses`, {
      title: 'Lunch',
      lineId: food.id,
      amountPaise,
      ...more,
    });
  const expense = (one: Expense) => `/orgs/${world.org.id}/expenses/${one.id}`;
  const decide = (one: Expense, decision: string, reason = '', version = one.version) =>
    world.call('post', `${expense(one)}/decide`, { version, decision, reason });
  const budget = async () => (await world.call('get', `${world.base}/budget`)).body as Budget;
  const scope = () => ({ organizationId: world.org.id, eventId: world.event.id });

  it('adds up like an independent count, for 50 budgets made by chance', async () => {
    const random = (max: number) => Math.floor(Math.random() * max);
    const STATUSES = ['requested', 'approved', 'paid', 'declined'] as const;
    const decidedBy = world.userId;
    for (let round = 0; round < 50; round += 1) {
      await ExpenseModel.deleteMany(scope());
      const docs = Array.from({ length: random(40) }, () => ({
        ...scope(),
        title: 'x',
        lineId: food.id,
        amountPaise: 1 + random(10_000_000),
        status: STATUSES[random(4)] ?? 'paid',
        requestedBy: world.userId,
        decidedBy,
      }));
      await ExpenseModel.insertMany(docs);
      const sum = (status: string) =>
        docs.filter((one) => one.status === status).reduce((all, one) => all + one.amountPaise, 0);
      const { lines, total, resultPaise } = await budget();
      expect(lines[0]).toMatchObject({
        requestedPaise: sum('requested'),
        approvedPaise: sum('approved'),
        paidPaise: sum('paid'),
        leftPaise: 100_000 - sum('approved') - sum('paid'),
      });
      expect(total.leftPaise).toBe(lines[0]?.leftPaise);
      expect(resultPaise).toBe(0 - sum('approved') - sum('paid'));
    }
  });

  it('counts what came in, without what went back', async () => {
    const payment = (orderId: string, status: PaymentDoc['status']) => ({ ...scope(), registrationId: world.room.id, orderId, amountPaise: 50_000, status, checkedAt: new Date() }); // prettier-ignore
    await PaymentModel.create([payment('a', 'paid'), payment('b', 'paid'), payment('c', 'open'), payment('d', 'returning')]); // prettier-ignore
    const back = (paymentId: string, status: RefundDoc['status'], reason: RefundDoc['reason']) => ({ ...scope(), registrationId: world.room.id, paymentId, amountPaise: 20_000, status, reason, touchedAt: new Date() }); // prettier-ignore
    await RefundModel.create([back('a', 'processed', 'approved'), back('b', 'failed', 'approved'), back('d', 'processed', 'too_late')]); // prettier-ignore
    for (const [name, stage] of Object.entries({ A: 'paid', B: 'agreed', C: 'talking' })) {
      await world.make(`${world.base}/sponsors`, { name, stage, amountPaise: 700_000 });
    }
    const { income, resultPaise } = await budget();
    expect(income).toEqual({ ticketsPaise: 80_000, sponsorsPaidPaise: 700_000, sponsorsOpenPaise: 700_000 }); // prettier-ignore
    expect(resultPaise).toBe(1_480_000);
  });

  it('is asked for by organisers, and given out by finance', async () => {
    await join(app, world, 'olga', 'organizer');
    await join(app, world, 'fin', 'finance');
    await join(app, world, 'vic', 'viewer');
    const asOne = (user: string) => as(app, user).call;
    const body = { title: 'Lunch', lineId: food.id, amountPaise: 5000 };
    expect((await asOne('vic')('get', `${world.base}/budget`)).status).toBe(403);
    expect((await asOne('vic')('post', `${world.base}/expenses`, body)).status).toBe(403);
    const asked = (await asOne('olga')('post', `${world.base}/expenses`, body)).body as Expense;
    expect(asked).toMatchObject({ status: 'requested', requestedBy: 'Test olga', decidedBy: null });
    const yes = { version: 1, decision: 'approved' };
    expect((await asOne('olga')('post', `${expense(asked)}/decide`, yes)).status).toBe(403);
    const line = { name: 'Gifts', plannedPaise: 1 };
    expect((await asOne('olga')('post', `${world.base}/budget/lines`, line)).status).toBe(403);
    const decided = (await asOne('fin')('post', `${expense(asked)}/decide`, yes)).body as Expense;
    expect(decided).toMatchObject({ status: 'approved', decidedBy: 'Test fin', version: 2 });
    // Finance adds receipts, and does not see the lists of guests
    expect((await asOne('fin')('post', `/orgs/${world.org.id}/files`, { name: 'bill.jpg', size: 5 })).status).toBe(201); // prettier-ignore
    expect((await asOne('fin')('get', `/orgs/${world.org.id}/files`)).status).toBe(403);
  });

  it('is not given out beyond the budget without a written reason', async () => {
    const [first, second] = [await ask(80_000), await ask(30_000)];
    expect((await decide(first, 'approved')).status).toBe(200);
    const refused = await decide(second, 'approved', 'ok');
    expect(refused.body).toMatchObject({
      type: 'urn:elswarm:problem:over-budget',
      detail: expect.stringContaining('₹100 more than what is left for Food') as string,
    });
    expect((await budget()).lines[0]).toMatchObject({ approvedPaise: 80_000, requestedPaise: 30_000, leftPaise: 20_000 }); // prettier-ignore
    const reason = 'More people came than we thought';
    expect((await decide(second, 'approved', reason)).body).toMatchObject({ status: 'approved', reason }); // prettier-ignore
    expect((await budget()).lines[0]?.leftPaise).toBe(-10_000);
  });

  it('cannot be given out twice by two people at the same moment', async () => {
    const both = [await ask(60_000), await ask(60_000), await ask(60_000)];
    const statuses = (await Promise.all(both.map((one) => decide(one, 'approved')))).map(
      ({ status }) => status,
    );
    expect(statuses.toSorted()).toEqual([200, 409, 409]);
    expect((await budget()).lines[0]?.leftPaise).toBe(40_000);
  });

  it('goes one way: decided once, paid only when approved, and then it stays', async () => {
    const one = await ask(5000);
    const pay = (version: number) =>
      world.call('post', `${expense(one)}/pay`, { version, paidOn: '2035-03-01' });
    expect((await pay(1)).body).toMatchObject({ type: 'urn:elswarm:problem:not-approved' });
    await decide(one, 'approved');
    // Somebody who still sees the version before
    expect((await decide(one, 'declined')).status).toBe(409);
    expect((await pay(2)).body).toMatchObject({ status: 'paid', paidOn: '2035-03-01', version: 3 });
    expect((await decide(one, 'declined', '', 3)).status).toBe(409);
    const two = await ask(5000);
    await decide(two, 'approved');
    // An order that is called off gives its money back to the budget
    expect((await decide(two, 'declined', 'Not needed', 2)).status).toBe(200);
    expect((await decide(two, 'approved', '', 3)).status).toBe(409);
    expect((await budget()).lines[0]?.leftPaise).toBe(95_000);
    expect((await world.call('delete', `${world.base}/budget/lines/${food.id}`)).status).toBe(409);
    // Records of money stay, so the event does too
    expect((await world.call('delete', world.base)).body).toMatchObject({ type: 'urn:elswarm:problem:event-has-payments' }); // prettier-ignore
  });

  it('takes nothing from another organisation', async () => {
    const other = await makeWorld(app, 'eve');
    const line = await other.make<BudgetLine>(`${other.base}/budget/lines`, { name: 'Food', plannedPaise: 5 }); // prettier-ignore
    const theirs = await picture(other);
    const post = (path: string, body: object) => world.call('post', `${world.base}/${path}`, body);
    const mine = { title: 'x', lineId: food.id, amountPaise: 5 };
    expect((await post('expenses', { ...mine, lineId: line.id })).status).toBe(404);
    expect((await post('expenses', { ...mine, receiptId: theirs })).status).toBe(404);
    expect((await post('receipts/read', { receiptId: theirs })).status).toBe(404);
    const promises = [{ id: 'a', text: 'Logo', dueOn: null, isDone: true, proofId: theirs }];
    expect((await post('sponsors', { name: 'ACME', promises })).status).toBe(404);
  });

  // Receipts ---------------------------------------------------------------------------------------

  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  async function picture(of: World, name = 'bill.jpeg', content = JPEG): Promise<string> {
    const path = `/orgs/${of.org.id}/files`;
    const { file, upload } = await of.make<CreatedFile>(path, { name, size: content.length });
    await request(addressOf(app)).put(`/api/v1${upload.path}`).type('application/octet-stream').send(content); // prettier-ignore
    await createFileCheck({ storage, scan: null })({
      organizationId: of.org.id,
      fileId: file.id,
    });
    return file.id;
  }
  const appWith = (...turns: Parameters<typeof scripted>) => {
    const model = scripted(...turns);
    const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const runner = createRunner({ model, logger, dailyTokens: 1000 });
    return { model, call: as(testApp({}, { runner, files: storage }), 'asha').call };
  };
  const reading = (receiptId: string) => [`${world.base}/receipts/read`, { receiptId }] as const;

  it('has receipts, which only open through the expense they belong to', async () => {
    const receiptId = await picture(world);
    const one = await ask(5000, { receiptId });
    expect(one.receiptId).toBe(receiptId);
    const link = (await world.call('post', `${expense(one)}/receipt-link`)).body as FileLink;
    const file = await request(addressOf(app)).get(`/api/v1${link.path}`);
    expect(file.body).toEqual(JPEG);
    const later = await ask(5000);
    expect((await world.call('post', `${expense(later)}/receipt-link`)).status).toBe(404);
    const added = await world.call('post', `${expense(later)}/receipt`, { version: 1, receiptId });
    expect(added.body).toMatchObject({ receiptId, version: 2 });
    // The name says JPEG, and the content says something else
    const fake = await picture(world, 'fake.jpg', Buffer.from('<script>alert(1)</script>'));
    expect((await world.call('post', `${expense(later)}/receipt`, { version: 2, receiptId: fake })).status).toBe(409); // prettier-ignore
  });

  it('fills in the form from a photo, and saves nothing', async () => {
    const receiptId = await picture(world);
    const { model, call } = appWith([
      ['save_fields', { title: 'Lunch boxes', vendor: 'Sagar Caterers', total: '₹ 12,450.00' }],
    ]);
    const guess = (await call('post', ...reading(receiptId))).body as ReceiptGuess;
    expect(guess).toEqual({ title: 'Lunch boxes', vendor: 'Sagar Caterers', amountPaise: 1_245_000 }); // prettier-ignore
    expect(await ExpenseModel.countDocuments(scope())).toBe(0);
    const [asked] = model.requests;
    expect(asked?.mustUse).toBe('save_fields');
    expect(asked?.tools.map(({ name }) => name)).toEqual(['save_fields']);
    expect(asked?.messages.at(-1)).toMatchObject({
      image: `data:image/jpeg;base64,${JPEG.toString('base64')}`,
    });
    // It counts for the allowance of the day like every other question
    expect(await UsageModel.countDocuments({ organizationId: world.org.id })).toBe(1);
  });

  it('leaves an amount empty that is not clear, and says so when nothing could be read', async () => {
    const receiptId = await picture(world);
    const unclear = appWith([['save_fields', { title: 'Tape', vendor: '', total: '12.5?' }]]);
    expect((await unclear.call('post', ...reading(receiptId))).body).toMatchObject({ amountPaise: null }); // prettier-ignore
    for (const turn of ['I cannot see it', [['save_fields', '{broken']], new Error('offline')]) {
      const { call } = appWith(turn as Parameters<typeof scripted>[0]);
      const res = await call('post', ...reading(receiptId));
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ detail: expect.stringContaining('by hand') as string });
    }
    const pdf = await picture(world, 'bill.pdf', Buffer.from('%PDF-1.7 x'));
    expect((await appWith('x').call('post', ...reading(pdf))).status).toBe(400);
  });

  // The assistant ------------------------------------------------------------------------------------

  const answerOf = async (...turns: Parameters<typeof scripted>) => {
    const { call } = appWith(...turns);
    const { id } = (await call('post', `${world.base}/runs`, { text: 'How much is left?' })).body as { id: string }; // prettier-ignore
    await call('get', `${world.base}/runs/${id}/events`);
    const { events } = (await call('get', `${world.base}/runs/${id}`)).body as Run;
    return events.flatMap((event) => ('text' in event ? [event.text] : [])).join('\n');
  };
  it('is told by the assistant, and a wrong amount is corrected by code', async () => {
    await decide(await ask(25_000), 'approved');
    const right = await answerOf([['read_budget', {}]], 'There is ₹750 left for food.');
    expect(right).toBe('There is ₹750 left for food.');
    const wrong = await answerOf([['read_budget', {}]], 'There is ₹850 left for food.');
    expect(wrong).toContain('An amount above is not in the budget.');
    expect(wrong).toContain('Food: planned ₹1,000, paid ₹0, approved ₹250, left ₹750');
    const invented = await answerOf('You still have ₹9,000.');
    expect(invented).toContain('I have not looked that amount up');
  });

  // Sponsors ---------------------------------------------------------------------------------------

  const readPage = (key: string) => request(addressOf(app)).get('/api/v1/public/sponsor').set('X-Sponsor', key); // prettier-ignore
  it('comes from sponsors, who each see their own page and nothing else', async () => {
    const proofId = await picture(world, 'stage.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]));
    const add = (name: string, promises: object[] = []) =>
      world.make<Sponsor>(`${world.base}/sponsors`, { name, stage: 'agreed', amountPaise: 5_000_000, contact: 'Ravi, 98765', note: 'Wants a discount', promises }); // prettier-ignore
    const logo = { id: 'logo', text: 'Logo on the stage', dueOn: '2035-03-01', isDone: true, proofId }; // prettier-ignore
    const [acme, bolt] = [await add('ACME', [logo]), await add('Bolt')];
    expect((await world.call('post', `${world.base}/sponsors`, { name: 'Bolt' })).status).toBe(409);
    const open = async ({ id }: Sponsor) =>
      (await world.make<{ key: string }>(`/orgs/${world.org.id}/sponsors/${id}/page`, {})).key;
    const key = await open(acme);
    const res = await readPage(key);
    const page = res.body as SponsorPage;
    expect(page).toMatchObject({ name: 'ACME', event: 'Demo Fest', amountPaise: 5_000_000, isPaid: false, slug: null }); // prettier-ignore
    expect(res.text).not.toMatch(/Bolt|Ravi|discount/);
    const proof = await request(addressOf(app)).get(`/api/v1${page.promises[0]?.proof ?? ''}`);
    expect(proof.status).toBe(200);

    expect(((await readPage(await open(bolt))).body as SponsorPage).name).toBe('Bolt');
    // A new address ends the old one, and closing ends both
    const next = await open(acme);
    expect((await readPage(key)).status).toBe(401);
    expect((await readPage(next)).status).toBe(200);
    await world.call('delete', `/orgs/${world.org.id}/sponsors/${acme.id}/page`);
    expect((await readPage(next)).status).toBe(401);
    expect((await readPage('')).status).toBe(401);
  });

  it('a sponsor who has paid stays in the records', async () => {
    const one = await world.make<Sponsor>(`${world.base}/sponsors`, { name: 'ACME' });
    const path = `/orgs/${world.org.id}/sponsors/${one.id}`;
    expect(one).toMatchObject({ stage: 'idea', amountPaise: 0, hasPage: false });
    const paid = await world.call('patch', path, { version: 1, stage: 'paid', amountPaise: 100 });
    expect(paid.body).toMatchObject({ stage: 'paid', version: 2, name: 'ACME' });
    expect((await world.call('patch', path, { version: 1, note: 'x' })).status).toBe(409);
    expect((await world.call('delete', path)).status).toBe(409);
    await world.call('patch', path, { version: 2, stage: 'agreed' });
    expect((await world.call('delete', path)).status).toBe(204);
  });
});
