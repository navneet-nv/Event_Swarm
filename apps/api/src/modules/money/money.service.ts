import {
  formatPaise,
  type Budget,
  type BudgetLine,
  type CreateBudgetLine,
  type CreateExpense,
  type DecideExpense,
  type Expense,
  type ExpenseStatus,
  type FileLink,
  type UpdateBudgetLine,
} from '@elswarm/shared';
import mongoose, { type ClientSession } from 'mongoose';
import type { Env } from '../../config/env.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { actorNames } from '../audit/actors.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import * as files from '../files/file.repo.ts';
import { linkToFile } from '../files/file.service.ts';
import { ticketIncome } from '../payments/payment.repo.ts';
import {
  BudgetLineModel,
  ExpenseModel,
  SponsorModel,
  type BudgetLineDoc,
  type ExpenseDoc,
} from './money.models.ts';

type Scope = { organizationId: string; eventId: string };
const scopeOf = (org: OrgContext, eventId: string): Scope => ({ organizationId: org.id, eventId });
const asId = (id: string) => new mongoose.Types.ObjectId(id);
export async function requireEvent(
  { organizationId, eventId }: Scope,
  session: ClientSession | null = null,
) {
  const event = await events.findEvent(organizationId, eventId, session);
  if (!event) throw notFound();
  return event;
}

// The sums ---------------------------------------------------------------------------------------

type Sums = Record<ExpenseStatus, number>;
const nothing = (): Sums => ({ requested: 0, approved: 0, paid: 0, declined: 0 });
/** The database adds up, in whole paise. */
async function sumsOf(
  { organizationId, eventId }: Scope,
  session: ClientSession | null = null,
): Promise<Map<string, Sums>> {
  const rows = await ExpenseModel.aggregate<{
    _id: { lineId: mongoose.Types.ObjectId; status: ExpenseStatus };
    sum: number;
  }>([
    { $match: { organizationId: asId(organizationId), eventId: asId(eventId) } },
    { $group: { _id: { lineId: '$lineId', status: '$status' }, sum: { $sum: '$amountPaise' } } },
  ]).session(session);
  const sums = new Map<string, Sums>();
  for (const { _id, sum } of rows) {
    const line = sums.get(_id.lineId.toString()) ?? nothing();
    line[_id.status] = sum;
    sums.set(_id.lineId.toString(), line);
  }
  return sums;
}
const leftOf = (planned: number, { approved, paid }: Sums) => planned - approved - paid;
const figures = (plannedPaise: number, sums: Sums) => ({
  plannedPaise,
  requestedPaise: sums.requested,
  approvedPaise: sums.approved,
  paidPaise: sums.paid,
  leftPaise: leftOf(plannedPaise, sums),
});

async function sponsorIncome({ organizationId, eventId }: Scope) {
  const rows = await SponsorModel.aggregate<{ _id: string; sum: number }>([
    { $match: { organizationId: asId(organizationId), eventId: asId(eventId) } },
    { $group: { _id: '$stage', sum: { $sum: '$amountPaise' } } },
  ]);
  const of = (stage: string) => rows.find(({ _id }) => _id === stage)?.sum ?? 0;
  return { sponsorsPaidPaise: of('paid'), sponsorsOpenPaise: of('agreed') };
}

export async function readBudget(org: OrgContext, eventId: string): Promise<Budget> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const [docs, sums, ticketsPaise, sponsors] = await Promise.all([
    BudgetLineModel.find({ ...scope })
      .sort({ _id: 1 })
      .lean<BudgetLineDoc[]>(),
    sumsOf(scope),
    ticketIncome(scope),
    sponsorIncome(scope),
  ]);
  const lines = docs.map(({ _id, name, version, plannedPaise }): BudgetLine => ({
    id: _id.toString(),
    name,
    version,
    ...figures(plannedPaise, sums.get(_id.toString()) ?? nothing()),
  }));
  const add = (pick: (line: BudgetLine) => number) =>
    lines.reduce((sum, line) => sum + pick(line), 0);
  const total = {
    plannedPaise: add((line) => line.plannedPaise),
    requestedPaise: add((line) => line.requestedPaise),
    approvedPaise: add((line) => line.approvedPaise),
    paidPaise: add((line) => line.paidPaise),
    leftPaise: add((line) => line.leftPaise),
  };
  const comesIn = ticketsPaise + sponsors.sponsorsPaidPaise + sponsors.sponsorsOpenPaise;
  return {
    lines,
    total,
    income: { ticketsPaise, ...sponsors },
    resultPaise: comesIn - total.approvedPaise - total.paidPaise,
  };
}

// The plan ---------------------------------------------------------------------------------------

async function withUniqueName<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('name-taken', `There is “${name}” already.`);
  }
}
const toEmptyLine = ({ _id, name, version, plannedPaise }: BudgetLineDoc, sums = nothing()) => ({
  id: _id.toString(),
  name,
  version,
  ...figures(plannedPaise, sums),
});

const MAX_LINES = 100;
export async function addLine(
  org: OrgContext,
  eventId: string,
  input: CreateBudgetLine,
): Promise<BudgetLine> {
  const scope = scopeOf(org, eventId);
  return withUniqueName(input.name, () =>
    inTransaction(async (session) => {
      await requireEvent(scope, session);
      if ((await BudgetLineModel.countDocuments({ ...scope }).session(session)) >= MAX_LINES) {
        throw conflict('too-many-lines', `A budget can have ${MAX_LINES} parts.`);
      }
      const [created] = await BudgetLineModel.create([{ ...scope, ...input }], { session });
      if (!created) throw new Error('MongoDB returned no part of the budget');
      await audit.record(org, 'budget.line_added', created._id, session, input);
      return toEmptyLine(created);
    }),
  );
}

export async function updateLine(
  org: OrgContext,
  eventId: string,
  lineId: string,
  { version, name, plannedPaise }: UpdateBudgetLine,
): Promise<BudgetLine> {
  const scope = scopeOf(org, eventId);
  const changes = {
    ...(name !== undefined && { name }),
    ...(plannedPaise !== undefined && { plannedPaise }),
  };
  return withUniqueName(name ?? '', () =>
    inTransaction(async (session) => {
      const filter = { ...scope, _id: lineId };
      const updated = await BudgetLineModel.findOneAndUpdate(
        { ...filter, version },
        { $set: changes, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      ).lean<BudgetLineDoc>();
      if (!updated) {
        if (await BudgetLineModel.exists(filter).session(session)) throw changedByOthers();
        throw notFound();
      }
      await audit.record(org, 'budget.line_changed', lineId, session, changes);
      return toEmptyLine(updated, (await sumsOf(scope, session)).get(lineId));
    }),
  );
}

export async function removeLine(org: OrgContext, eventId: string, lineId: string): Promise<void> {
  const scope = scopeOf(org, eventId);
  await inTransaction(async (session) => {
    await lockLine(scope, lineId, session);
    if (await ExpenseModel.exists({ ...scope, lineId }).session(session)) {
      throw conflict('line-in-use', 'Something was bought or asked for from this part already.');
    }
    await BudgetLineModel.deleteOne({ ...scope, _id: lineId }, { session });
    await audit.record(org, 'budget.line_removed', lineId, session);
  });
}

/** From here to the end of the transaction nobody else decides about money from this part. */
async function lockLine(scope: Scope, lineId: string, session: ClientSession) {
  const line = await BudgetLineModel.findOneAndUpdate(
    { ...scope, _id: lineId },
    { $set: { touched: new mongoose.Types.ObjectId() } },
    { session, returnDocument: 'after' },
  ).lean<BudgetLineDoc>();
  if (!line) throw notFound('This part of the budget does not exist any more.');
  return line;
}

// What is bought ---------------------------------------------------------------------------------

async function toExpenses(docs: ExpenseDoc[]): Promise<Expense[]> {
  const ids = docs.flatMap(({ requestedBy, decidedBy }) =>
    [requestedBy, ...(decidedBy ? [decidedBy] : [])].map(String),
  );
  const actors = await actorNames(ids);
  return docs.map((doc) => ({
    id: doc._id.toString(),
    title: doc.title,
    vendor: doc.vendor,
    lineId: doc.lineId.toString(),
    amountPaise: doc.amountPaise,
    status: doc.status,
    receiptId: doc.receiptId?.toString() ?? null,
    requestedBy: actors(doc.requestedBy.toString()).name,
    decidedBy: doc.decidedBy && actors(doc.decidedBy.toString()).name,
    reason: doc.reason,
    paidOn: doc.paidOn,
    createdAt: doc.createdAt.toISOString(),
    version: doc.version,
  }));
}
const toExpense = async (doc: ExpenseDoc) => (await toExpenses([doc]))[0] as Expense;

/** More than anybody reads, and few enough for one page. */
const MAX_EXPENSES = 1000;
export async function listExpenses(org: OrgContext, eventId: string): Promise<Expense[]> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const docs = await ExpenseModel.find({ ...scope })
    .sort({ createdAt: -1, _id: -1 })
    .limit(MAX_EXPENSES)
    .lean<ExpenseDoc[]>();
  return toExpenses(docs);
}

/** A photo or a PDF of ours that was looked at. */
export async function requirePicture(organizationId: string, fileId: string, kinds: string[]) {
  const file = await files.find(organizationId, fileId);
  if (!file) throw notFound('This file does not exist.');
  if (file.status !== 'ready') throw conflict('not-ready', 'This file cannot be used (yet).');
  if (!kinds.includes(file.type)) throw badRequest(`Only these: ${kinds.join(', ')}.`);
  return file;
}
const RECEIPTS = ['jpg', 'png', 'pdf'];

export async function requestExpense(
  org: OrgContext,
  eventId: string,
  input: CreateExpense,
): Promise<Expense> {
  const scope = scopeOf(org, eventId);
  if (input.receiptId) await requirePicture(org.id, input.receiptId, RECEIPTS);
  const created = await inTransaction(async (session) => {
    await requireEvent(scope, session);
    await lockLine(scope, input.lineId, session);
    if ((await ExpenseModel.countDocuments({ ...scope }).session(session)) >= MAX_EXPENSES) {
      throw conflict('too-many-expenses', `There can be ${MAX_EXPENSES} of them for one event.`);
    }
    const values = { ...scope, ...input, requestedBy: org.userId };
    const [doc] = await ExpenseModel.create([values], { session });
    if (!doc) throw new Error('MongoDB returned no expense');
    const { amountPaise } = input;
    await audit.record(org, 'expense.requested', doc._id, session, { amountPaise });
    return doc.toObject();
  });
  return toExpense(created);
}

/** Changes it from one of these states. Somebody who was quicker wins. */
async function moveExpense(
  { organizationId }: Scope,
  { expenseId, version }: { expenseId: string; version: number },
  from: ExpenseStatus[],
  changes: Partial<ExpenseDoc>,
  session: ClientSession,
): Promise<ExpenseDoc> {
  const filter = { organizationId, _id: expenseId };
  const updated = await ExpenseModel.findOneAndUpdate(
    { ...filter, version, status: mongoose.trusted({ $in: from }) },
    { $set: changes, $inc: { version: 1 } },
    { session, returnDocument: 'after' },
  ).lean<ExpenseDoc>();
  if (!updated) throw changedByOthers();
  return updated;
}
async function requireExpense(
  organizationId: string,
  expenseId: string,
  session: ClientSession | null = null,
) {
  const doc = await ExpenseModel.findOne({ organizationId, _id: expenseId })
    .session(session)
    .lean<ExpenseDoc>();
  if (!doc) throw notFound();
  return doc;
}

export async function decideExpense(
  org: OrgContext,
  expenseId: string,
  { version, decision, reason }: DecideExpense,
): Promise<Expense> {
  const decided = await inTransaction(async (session) => {
    const before = await requireExpense(org.id, expenseId, session);
    const scope = scopeOf(org, before.eventId.toString());
    const lineId = before.lineId.toString();
    const line = await lockLine(scope, lineId, session);
    if (decision === 'approved' && before.status === 'requested') {
      const sums = (await sumsOf(scope, session)).get(lineId) ?? nothing();
      const missing = before.amountPaise - leftOf(line.plannedPaise, sums);
      if (missing > 0 && reason.length < 5) {
        throw conflict(
          'over-budget',
          `This is ${formatPaise(missing)} more than what is left for ${line.name}. Write down why it is still right.`,
        );
      }
    }
    // An order can be called off until it is paid
    const from: ExpenseStatus[] =
      decision === 'declined' ? ['requested', 'approved'] : ['requested'];
    const changes = { status: decision, reason, decidedBy: asId(org.userId) };
    const after = await moveExpense(scope, { expenseId, version }, from, changes, session);
    const { amountPaise } = before;
    await audit.record(org, `expense.${decision}`, expenseId, session, { amountPaise });
    return after;
  });
  return toExpense(decided);
}

export async function payExpense(
  org: OrgContext,
  expenseId: string,
  { version, paidOn }: { version: number; paidOn: string },
): Promise<Expense> {
  const paid = await inTransaction(async (session) => {
    const before = await requireExpense(org.id, expenseId, session);
    if (before.status !== 'approved') {
      throw conflict('not-approved', 'Only something that was approved can be paid.');
    }
    const scope = scopeOf(org, before.eventId.toString());
    const changes = { status: 'paid' as const, paidOn };
    const after = await moveExpense(scope, { expenseId, version }, ['approved'], changes, session);
    const { amountPaise } = before;
    await audit.record(org, 'expense.paid', expenseId, session, { amountPaise });
    return after;
  });
  return toExpense(paid);
}

/** The receipt often comes after the money went. */
export async function addReceipt(
  org: OrgContext,
  expenseId: string,
  { version, receiptId }: { version: number; receiptId: string },
): Promise<Expense> {
  await requirePicture(org.id, receiptId, RECEIPTS);
  const updated = await inTransaction(async (session) => {
    const before = await requireExpense(org.id, expenseId, session);
    const scope = scopeOf(org, before.eventId.toString());
    const from: ExpenseStatus[] = ['requested', 'approved', 'paid'];
    const changes = { receiptId: asId(receiptId) };
    const after = await moveExpense(scope, { expenseId, version }, from, changes, session);
    await audit.record(org, 'expense.receipt_added', expenseId, session);
    return after;
  });
  return toExpense(updated);
}

/** For finance, who may see receipts and not the other files of the organisation. */
export async function linkToReceipt(
  org: OrgContext,
  expenseId: string,
  env: Pick<Env, 'LINK_SECRET'>,
): Promise<FileLink> {
  const { receiptId } = await requireExpense(org.id, expenseId);
  if (!receiptId) throw notFound('There is no receipt.');
  return linkToFile(org, receiptId.toString(), env);
}
