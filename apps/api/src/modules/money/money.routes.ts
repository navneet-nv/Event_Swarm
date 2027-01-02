import {
  AddReceiptSchema,
  BudgetLineSchema,
  BudgetSchema,
  CreateBudgetLineSchema,
  CreateExpenseSchema,
  CreateSponsorSchema,
  DecideExpenseSchema,
  ExpenseListSchema,
  ExpenseSchema,
  FileLinkSchema,
  PayExpenseSchema,
  ReadReceiptSchema,
  ReceiptGuessSchema,
  SponsorKeySchema,
  SponsorListSchema,
  SponsorPageSchema,
  SponsorSchema,
  UpdateBudgetLineSchema,
  UpdateSponsorSchema,
} from '@elswarm/shared';
import type { AppDependencies } from '../../app.ts';
import type { OrgEndpoints, PublicEndpoints } from '../../lib/endpoint.ts';
import * as money from './money.service.ts';
import { readReceipt } from './receipt.ts';
import * as sponsors from './sponsor.service.ts';

const view = 'money:view';
const decide = 'money:approve';
type Needs = Pick<AppDependencies, 'env' | 'files' | 'runner'>;

export function addMoneyRoutes(route: OrgEndpoints, { env, files, runner }: Needs): void {
  const budget = '/events/:eventId/budget';
  route.get(
    budget,
    { summary: 'Read the budget with its sums', allow: view, response: BudgetSchema },
    ({ org, params }) => money.readBudget(org, params.eventId),
  );
  route.post(
    `${budget}/lines`,
    {
      summary: 'Add a part to the budget',
      allow: decide,
      body: CreateBudgetLineSchema,
      response: BudgetLineSchema,
      status: 201,
    },
    ({ org, params, body }) => money.addLine(org, params.eventId, body),
  );
  route.patch(
    `${budget}/lines/:lineId`,
    {
      summary: 'Change a part of the budget',
      allow: decide,
      body: UpdateBudgetLineSchema,
      response: BudgetLineSchema,
    },
    ({ org, params, body }) => money.updateLine(org, params.eventId, params.lineId, body),
  );
  route.delete(
    `${budget}/lines/:lineId`,
    { summary: 'Remove a part of the budget from which nothing was bought', allow: decide },
    ({ org, params }) => money.removeLine(org, params.eventId, params.lineId),
  );

  const expenses = '/events/:eventId/expenses';
  route.get(
    expenses,
    { summary: 'List what is bought, newest first', allow: view, response: ExpenseListSchema },
    async ({ org, params }) => ({ data: await money.listExpenses(org, params.eventId) }),
  );
  route.post(
    expenses,
    {
      summary: 'Ask for money for something',
      allow: view,
      body: CreateExpenseSchema,
      response: ExpenseSchema,
      status: 201,
    },
    ({ org, params, body }) => money.requestExpense(org, params.eventId, body),
  );
  route.post(
    '/events/:eventId/receipts/read',
    {
      summary: 'Read a photo of a receipt. Nothing is saved',
      allow: view,
      body: ReadReceiptSchema,
      response: ReceiptGuessSchema,
      notRepeatable: 'It is only a suggestion',
    },
    ({ org, params, body, req }) =>
      readReceipt(org, params.eventId, body.receiptId, { files, runner }, req),
  );
  const expense = '/expenses/:expenseId';
  route.post(
    `${expense}/decide`,
    {
      summary: 'Approve something, or decline it',
      allow: decide,
      body: DecideExpenseSchema,
      response: ExpenseSchema,
    },
    ({ org, params, body }) => money.decideExpense(org, params.expenseId, body),
  );
  route.post(
    `${expense}/pay`,
    {
      summary: 'Write down that it was paid. No money moves',
      allow: decide,
      body: PayExpenseSchema,
      response: ExpenseSchema,
    },
    ({ org, params, body }) => money.payExpense(org, params.expenseId, body),
  );
  route.post(
    `${expense}/receipt`,
    {
      summary: 'Add a receipt',
      allow: view,
      body: AddReceiptSchema,
      response: ExpenseSchema,
    },
    ({ org, params, body }) => money.addReceipt(org, params.expenseId, body),
  );
  route.post(
    `${expense}/receipt-link`,
    {
      summary: 'Get an address for the receipt',
      allow: view,
      response: FileLinkSchema,
      notRepeatable: 'An address is only good for five minutes',
    },
    ({ org, params }) => money.linkToReceipt(org, params.expenseId, env),
  );

  const list = '/events/:eventId/sponsors';
  route.get(
    list,
    { summary: 'List sponsors by name', allow: view, response: SponsorListSchema },
    async ({ org, params }) => ({ data: await sponsors.listSponsors(org, params.eventId) }),
  );
  route.post(
    list,
    {
      summary: 'Add a sponsor',
      allow: view,
      body: CreateSponsorSchema,
      response: SponsorSchema,
      status: 201,
    },
    ({ org, params, body }) => sponsors.addSponsor(org, params.eventId, body),
  );
  const sponsor = '/sponsors/:sponsorId';
  route.patch(
    sponsor,
    {
      summary: 'Change a sponsor, or what was promised to them',
      allow: view,
      body: UpdateSponsorSchema,
      response: SponsorSchema,
    },
    ({ org, params, body }) => sponsors.updateSponsor(org, params.sponsorId, body),
  );
  route.delete(
    sponsor,
    { summary: 'Remove a sponsor who has not paid', allow: view },
    ({ org, params }) => sponsors.removeSponsor(org, params.sponsorId),
  );
  route.post(
    `${sponsor}/page`,
    {
      summary: 'Make a page for a sponsor. The address before stops working',
      allow: view,
      response: SponsorKeySchema,
      status: 201,
      notRepeatable: 'The key is shown once',
    },
    ({ org, params }) => sponsors.openPage(org, params.sponsorId),
  );
  route.delete(
    `${sponsor}/page`,
    { summary: 'Close the page of a sponsor', allow: view },
    ({ org, params }) => sponsors.closePage(org, params.sponsorId),
  );
}

export function addPublicSponsorRoutes(
  route: PublicEndpoints,
  env: Pick<AppDependencies['env'], 'LINK_SECRET'>,
): void {
  route.get(
    '/sponsor',
    { summary: 'Read the page of a sponsor', response: SponsorPageSchema },
    ({ req }) => sponsors.readPage(req.get('x-sponsor'), env),
  );
}
