import type { Campaign, CreateProposal, Delivery, Proposal } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org, problem, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const at = '2027-01-01T10:00:00.000Z';
const ben = { personId: 'b'.repeat(24), name: 'Ben', part: 'speaker' as const };
const maya = { personId: 'c'.repeat(24), name: 'Maya', part: 'host' as const };
const sessions = [
  session({ people: [maya, ben] }),
  session({ id: 'd'.repeat(24), title: 'Panel', people: [maya] }),
  session({ id: 'e'.repeat(24), title: 'Lunch' }),
];
const proposalOf = ({ action }: CreateProposal, status: Proposal['status']): Proposal => {
  if (action.kind !== 'message.send_campaign') throw new Error('Not a message');
  const { kind, subject, text, personIds } = action;
  return {
    id: 'f'.repeat(24),
    eventId: event.id,
    action,
    preview: {
      kind,
      subject,
      text,
      recipients: personIds.length,
      withoutAddress: ['Carl'],
      unsubscribed: 1,
      examples: [{ name: 'Maya', subject, text: 'Hello Maya' }],
    },
    reason: '',
    hash: 'a'.repeat(64),
    status,
    history: [{ status: 'pending', at, by: { name: 'Asha', kind: 'person' } }],
    problem: null,
    expiresAt: '2099-01-01T00:00:00.000Z',
    replaces: null,
    replacedBy: null,
  };
};
const none = {
  pending: 0,
  attempting: 0,
  sent: 0,
  delivered: 0,
  failed: 0,
  unknown: 0,
  cancelled: 0,
};
const campaign = (changes: Partial<Campaign> = {}): Campaign => ({
  id: '9'.repeat(24),
  subject: 'News',
  status: 'finished',
  counts: { ...none, sent: 3, delivered: 2, failed: 1 },
  createdAt: at,
  ...changes,
});

let asked: CreateProposal[];
let campaigns: Campaign[];
let hasEmail: boolean;
let status: Proposal['status'];
beforeEach(() => {
  asked = [];
  campaigns = [];
  hasEmail = true;
  status = 'pending';
});
function serve() {
  const current = () => HttpResponse.json(proposalOf(asked[0] as CreateProposal, status));
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: sessions, nextCursor: null })),
    http.get(`${ORG}/messages/status`, () =>
      HttpResponse.json({ email: hasEmail, phone: false, payments: false }),
    ),
    http.get(`${EVENT}/campaigns`, () => HttpResponse.json({ data: campaigns, nextCursor: null })),
    http.post(`${ORG}/proposals`, async ({ request }) => {
      asked.push((await request.json()) as CreateProposal);
      return current();
    }),
    http.get(`${ORG}/proposals/${'f'.repeat(24)}`, current),
    http.post(`${ORG}/proposals/${'f'.repeat(24)}/approve`, () => {
      status = 'done';
      campaigns = [campaign()];
      return current();
    }),
  );
  renderPage(`/app/orgs/${org().id}/events/${event.id}/messages`);
}
const look = () => screen.getByRole('button', { name: 'Look at it before it goes out' });
async function write(text: string) {
  await userEvent.type(await screen.findByLabelText('Subject'), 'News');
  // "{" starts a key name for userEvent
  await userEvent.type(screen.getByLabelText('Text'), text.replaceAll('{', '{{'));
}

describe('writing to the people of an event', () => {
  it('shows who gets it first, and sends it only after a click on that', async () => {
    serve();
    await write('Hello {{name}}');
    expect(screen.getByText('2 people')).toBeVisible();
    await userEvent.click(look());
    const card = within(await screen.findByRole('article', { name: 'Suggested message' }));
    expect(asked).toEqual([
      {
        eventId: event.id,
        reason: '',
        action: {
          kind: 'message.send_campaign',
          subject: 'News',
          text: 'Hello {{name}}',
          personIds: [maya.personId, ben.personId],
        },
      },
    ]);
    expect(card.getByText('Hello Maya')).toBeVisible();
    expect(card.getByText('Without an address, so not reached: Carl')).toBeVisible();
    expect(card.getByText('Left out, because they do not want emails: 1')).toBeVisible();
    expect(screen.getByText('Nothing was sent yet.')).toBeVisible();

    await userEvent.click(card.getByRole('button', { name: 'Send to 2 people' }));
    expect(await screen.findByText(/Sent to 5 of 6, 2 known to have arrived, 1 not delivered$/)).toBeVisible(); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Write another one' }));
    expect(await screen.findByLabelText('Subject')).toHaveValue('');
  });

  it('reaches only the people of the chosen sessions', async () => {
    serve();
    await write('Hello');
    await userEvent.click(screen.getByLabelText('The people of some sessions'));
    expect(look()).toBeDisabled();
    expect(screen.getByText('No people')).toBeVisible();
    expect(screen.getByLabelText(/Lunch \(nobody\)/)).toBeDisabled();
    await userEvent.click(screen.getByLabelText('09:00 Panel (1)'));
    await userEvent.click(look());
    await waitFor(() => expect(asked[0]?.action).toMatchObject({ personIds: [maya.personId] }));
  });

  it('does not let a placeholder through that nobody can fill in', async () => {
    serve();
    await write('Hello {{surname}}');
    expect(screen.getByRole('alert')).toHaveTextContent('{{surname}} cannot be filled in.');
    expect(look()).toBeDisabled();
  });

  it('says what is missing when no email service is connected, and why something is refused', async () => {
    hasEmail = false;
    serve();
    expect(await screen.findByText(/No email service is connected/)).toBeVisible();
    const detail = 'None of these people can be reached by email.';
    server.use(
      http.post(`${ORG}/proposals`, () => HttpResponse.json(problem(400, detail), { status: 400 })),
    );
    await write('Hello');
    await userEvent.click(look());
    expect(await screen.findByRole('alert')).toHaveTextContent(detail);
    expect(screen.getByLabelText('Text')).toHaveValue('Hello');
  });

  it('is not for somebody who may only look', async () => {
    serve();
    server.use(http.get(ORG, () => HttpResponse.json(org({ role: 'viewer' }))));
    expect(
      await screen.findByText('Only people who plan events can write messages.'),
    ).toBeVisible();
    expect(screen.queryByLabelText('Subject')).toBeNull();
  });
});

it('says for each person what happened, with the reason', async () => {
  campaigns = [campaign({ status: 'stopped' })];
  serve();
  const rows: Delivery[] = [
    { id: '1', name: 'Ben', status: 'failed', problem: 'This address does not exist.', at },
    { id: '2', name: 'Maya', status: 'delivered', problem: null, at },
  ];
  server.use(
    http.get(`${ORG}/campaigns/${campaign().id}/deliveries`, () =>
      HttpResponse.json({ data: rows, nextCursor: null }),
    ),
  );
  expect(await screen.findByText(/^Stopped, because too many/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Who got it: News' }));
  const list = within(await screen.findByRole('list', { name: 'Who got “News”' }));
  expect(list.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
    'BenNot delivered: This address does not exist.',
    'MayaArrived',
  ]);
});

describe('a person who has had enough', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_URL', API_URL);
  });

  it('leaves with one click, and not by opening the page', async () => {
    let calls = 0;
    server.use(
      http.post(`${API_URL}/unsubscribe/abc.def`, () => {
        calls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage('/unsubscribe/abc.def');
    const button = await screen.findByRole('button', { name: 'Stop the emails' });
    expect(calls).toBe(0);
    await userEvent.click(button);
    expect(await screen.findByText(/^Done\. You will not get any more emails/)).toBeVisible();
    expect(calls).toBe(1);
  });

  it('is told when the link is broken', async () => {
    const detail = 'This link is not valid any more.';
    server.use(
      http.post(`${API_URL}/unsubscribe/abc`, () =>
        HttpResponse.json(problem(403, detail), { status: 403 }),
      ),
    );
    renderPage('/unsubscribe/abc');
    await userEvent.click(await screen.findByRole('button', { name: 'Stop the emails' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(detail);
  });
});
