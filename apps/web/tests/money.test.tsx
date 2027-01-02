import { File as NodeFile } from 'node:buffer';
import type { Budget, BudgetLine, Expense, Sponsor, SponsorPage } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const page = (name: string) => `/app/orgs/${org().id}/events/${event.id}/${name}`;
const line = (letter: string, name: string, changes: Partial<BudgetLine> = {}): BudgetLine => ({
  id: letter.repeat(24), name, version: 3, plannedPaise: 1_000_000, requestedPaise: 0, approvedPaise: 0, paidPaise: 0, leftPaise: 1_000_000,
  ...changes,
}); // prettier-ignore
const food = line('a', 'Food', { requestedPaise: 500_000, approvedPaise: 200_000, paidPaise: 500_000, leftPaise: 300_000 }); // prettier-ignore
const over = line('b', 'Prizes', { approvedPaise: 1_250_000, leftPaise: -250_000 });
const expense = (changes: Partial<Expense> = {}): Expense => ({
  id: 'e'.repeat(24), title: 'Lunch', vendor: 'Sagar', lineId: food.id, amountPaise: 500_000, status: 'requested', receiptId: null,
  requestedBy: 'Olga', decidedBy: null, reason: '', paidOn: null, createdAt: event.startsAt, version: 1,
  ...changes,
}); // prettier-ignore

describe('the budget', () => {
  let sent: [string, unknown][];
  let expenses: Expense[];
  const budget: Budget = {
    lines: [food, over],
    total: { plannedPaise: 2_000_000, requestedPaise: 500_000, approvedPaise: 1_450_000, paidPaise: 500_000, leftPaise: 50_000 },
    income: { ticketsPaise: 300_000, sponsorsPaidPaise: 1_000_000, sponsorsOpenPaise: 200_000 },
    resultPaise: -450_000,
  }; // prettier-ignore
  beforeEach(() => {
    sent = [];
    expenses = [expense()];
  });
  function open(role: 'owner' | 'organizer' | 'viewer' = 'owner') {
    const note = async ({ request }: { request: Request }) => {
      const text = await request.text();
      sent.push([new URL(request.url).pathname.split('/').slice(-2).join('/'), text && JSON.parse(text)]); // prettier-ignore
    };
    server.use(
      http.get(ORG, () => HttpResponse.json(org({ role }))),
      http.get(`${EVENT}/budget`, () => HttpResponse.json(budget)),
      http.get(`${EVENT}/expenses`, () => HttpResponse.json({ data: expenses })),
      http.post(`${EVENT}/expenses`, async (info) => {
        await note(info);
        return HttpResponse.json(expense(), { status: 201 });
      }),
      http.post(`${ORG}/expenses/:id/:what`, async (info) => {
        await note(info);
        return HttpResponse.json(expense());
      }),
      http.post(`${EVENT}/budget/lines`, async (info) => {
        await note(info);
        return HttpResponse.json(food, { status: 201 });
      }),
    );
    renderPage(page('money'));
  }

  it('shows the sums of the server, and says when a part is over', async () => {
    open();
    expect(await screen.findByText('₹20,000')).toBeVisible();
    expect(screen.getByText('Missing in the end').nextSibling).toHaveTextContent('₹4,500');
    expect(screen.getByText('⚠ ₹2,500 more than planned')).toBeVisible();
    expect(screen.getByText('₹5,000 paid · ₹2,000 approved · ₹5,000 asked for')).toBeVisible();
  });

  it('asks finance for a reason when it is more than what is left', async () => {
    open();
    const approve = await screen.findByRole('button', { name: 'Approve: Lunch' });
    expect(approve).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Why is it right, although only ₹3,000 is left/), 'More people'); // prettier-ignore
    await userEvent.click(approve);
    await waitFor(() => expect(sent).toEqual([[`${expense().id}/decide`, { version: 1, decision: 'approved', reason: 'More people' }]])); // prettier-ignore
  });

  it('lets an organiser ask, and not decide', async () => {
    expenses = [expense(), expense({ id: 'f'.repeat(24), title: 'Tape', status: 'approved' })];
    open('organizer');
    await userEvent.type(await screen.findByLabelText('What is it?'), 'Cups');
    await userEvent.type(screen.getByLabelText('Amount in ₹'), '1,250.50');
    await userEvent.selectOptions(screen.getByLabelText('Part of the budget'), 'Food');
    expect(screen.getByText('₹3,000 is left for Food.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Ask for it' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.[1]).toEqual({ title: 'Cups', vendor: '', lineId: food.id, amountPaise: 125_050, receiptId: null }); // prettier-ignore
    for (const name of [/^Approve/, /^Decline/, /^Mark as paid/, /^Change/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    // Everybody in the team can add a receipt
    expect(screen.getByLabelText('Add a receipt: Tape')).toBeEnabled();
  });

  it('fills in the form from a photo, and sends nothing by itself', async () => {
    const fileId = '5'.repeat(24);
    const file = { id: fileId, name: 'bill.jpg', type: 'jpg', size: 3, status: 'ready', problem: null, isScanned: true, createdAt: event.startsAt }; // prettier-ignore
    open('organizer');
    server.use(
      http.post(`${ORG}/files`, () => HttpResponse.json({ file: { ...file, status: 'waiting' }, upload: { path: '/uploads/x', expiresAt: event.endsAt } }, { status: 201 })),
      http.put(`${API_URL}/uploads/x`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${ORG}/files/${fileId}`, () => HttpResponse.json(file)),
      http.post(`${EVENT}/receipts/read`, () => HttpResponse.json({ title: 'Lunch boxes', vendor: 'Sagar', amountPaise: null })),
    ); // prettier-ignore
    // jsdom has a File of its own, which fetch does not know. The browser tests use the real one.
    const photo = new NodeFile(['jpg'], 'bill.jpg', { type: 'image/jpeg' }) as unknown as File;
    await userEvent.upload(await screen.findByLabelText(/^Photo of the receipt/), photo, {
      applyAccept: false,
    });
    expect(await screen.findByText(/An AI has filled in the form/)).toBeVisible();
    expect(screen.getByLabelText('What is it?')).toHaveValue('Lunch boxes');
    // It was not sure about the amount, so somebody has to type it
    expect(screen.getByLabelText('Amount in ₹')).toHaveValue('');
    await userEvent.selectOptions(screen.getByLabelText('Part of the budget'), 'Food');
    const button = screen.getByRole('button', { name: 'Ask for it' });
    expect(button).toBeDisabled();
    expect(sent).toEqual([]);
    await userEvent.type(screen.getByLabelText('Amount in ₹'), '450');
    await userEvent.click(button);
    await waitFor(() => expect(sent[0]?.[1]).toMatchObject({ amountPaise: 45_000, receiptId: fileId })); // prettier-ignore
  });

  it('keeps what was typed when the photo cannot be read', async () => {
    open('organizer');
    server.use(http.post(`${ORG}/files`, () => HttpResponse.json(problem(400, 'This is not a JPEG picture.'), { status: 400 }))); // prettier-ignore
    await userEvent.type(await screen.findByLabelText('What is it?'), 'Cups');
    await userEvent.upload(screen.getByLabelText(/^Photo of the receipt/), new File(['x'], 'bill.jpg', { type: 'image/jpeg' })); // prettier-ignore
    expect(await screen.findByText('This is not a JPEG picture.')).toBeVisible();
    expect(screen.getByLabelText('What is it?')).toHaveValue('Cups');
  });

  it('is not for somebody who only looks', async () => {
    open('viewer');
    expect(await screen.findByText(/Only people who plan events, and finance/)).toBeVisible();
  });
});

describe('sponsors', () => {
  const acme: Sponsor = {
    id: 'c'.repeat(24), name: 'ACME', stage: 'agreed', amountPaise: 5_000_000, contact: 'Ravi', note: '', hasPage: false, version: 4,
    promises: [{ id: 'logo', text: 'Logo on the stage', dueOn: null, isDone: false, proofId: null }],
  }; // prettier-ignore

  it('are changed with what was promised to them, and get an address of their own', async () => {
    const sent: unknown[] = [];
    server.use(
      http.get(ORG, () => HttpResponse.json(org({ role: 'organizer' }))),
      http.get(`${EVENT}/sponsors`, () => HttpResponse.json({ data: [acme] })),
      http.patch(`${ORG}/sponsors/${acme.id}`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(acme);
      }),
      http.post(`${ORG}/sponsors/${acme.id}/page`, () => HttpResponse.json({ key: 'esp_x' }, { status: 201 })), // prettier-ignore
    );
    renderPage(page('sponsors'));
    const list = within(await screen.findByRole('list', { name: 'Sponsors' }));
    await userEvent.click(list.getByText('₹50,000 · 0 of 1 promises kept'));
    await userEvent.click(list.getByLabelText('Done'));
    await userEvent.selectOptions(list.getByLabelText('Where we are'), 'Paid');
    await userEvent.click(list.getByRole('button', { name: 'Add a promise' }));
    // An empty promise is none
    expect(list.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(list.getByRole('button', { name: 'Remove promise 2' }));
    await userEvent.click(list.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ version: 4, stage: 'paid', amountPaise: 5_000_000, promises: [{ id: 'logo', isDone: true }] }); // prettier-ignore
    await userEvent.click(list.getByRole('button', { name: 'Make the page' }));
    expect(await list.findByLabelText('Address of the page for ACME')).toHaveValue(`${window.location.origin}/sponsor#esp_x`); // prettier-ignore
  });

  it('see their own page with the key behind the #', async () => {
    vi.stubEnv('VITE_API_URL', API_URL);
    const theirs: SponsorPage = {
      event: 'Demo Fest', slug: null, organization: 'Robotics Club', name: 'ACME', amountPaise: 5_000_000, isPaid: false,
      promises: [{ text: 'Logo on the stage', dueOn: '2027-03-01', isDone: true, proof: '/downloads/abc' }, { text: 'A talk', dueOn: null, isDone: false, proof: null }],
    }; // prettier-ignore
    server.use(
      http.get(`${API_URL}/public/sponsor`, ({ request }) =>
        request.headers.get('x-sponsor') === 'esp_x'
          ? HttpResponse.json(theirs)
          : HttpResponse.json(problem(401, 'This link is not valid any more.'), { status: 401 }),
      ),
    );
    renderPage('/sponsor#esp_x');
    expect(await screen.findByText('₹50,000')).toBeVisible();
    expect(screen.getByText('Not received yet')).toBeVisible();
    expect(screen.getByText('Until Monday 1 March')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Download the photo' })).toHaveAttribute('href', `${API_URL}/downloads/abc`); // prettier-ignore
  });
});
