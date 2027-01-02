import type {
  PublicRegistration,
  Question,
  RefundTicket,
  Register,
  Registered,
  Registration,
  Ticket,
  TicketType,
} from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import decodeQR from 'qr/decode.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const CODE = 'Ab-_'.repeat(5) + 'xy';
const PUBLIC = `${API_URL}/public/events/demo-fest`;
const at = '2027-01-01T10:00:00.000Z';

describe('registering on the public page', () => {
  const food: Question = { id: 'food', label: 'What do you eat?', kind: 'choice', options: ['Veg', 'Jain'], isRequired: true }; // prettier-ignore
  const offer = (changes: Partial<PublicRegistration> = {}): PublicRegistration => ({
    ticketTypes: [
      {
        id: 'a'.repeat(24),
        name: 'Visitor',
        description: 'For both days',
        pricePaise: 0,
        state: 'free',
      },
      { id: 'b'.repeat(24), name: 'Workshop', description: '', pricePaise: 0, state: 'full' },
      { id: 'c'.repeat(24), name: 'Early bird', description: '', pricePaise: 0, state: 'closed' },
    ],
    questions: [food],
    canWait: true,
    ...changes,
  });
  let sent: Register[];
  beforeEach(() => {
    sent = [];
    vi.stubEnv('VITE_API_URL', API_URL);
  });
  async function open(given: PublicRegistration, answer: () => Response) {
    server.use(
      http.get(PUBLIC, () =>
        HttpResponse.json({
          slug: 'demo-fest', name: 'Demo Fest', about: '', timezone: 'Asia/Kolkata', helpline: null, sessions: [],
          startsAt: '2027-03-01T03:30:00.000Z', endsAt: '2027-03-02T12:30:00.000Z',
        }),
      ),
      http.get(`${PUBLIC}/registration`, () => HttpResponse.json(given)),
      http.post(`${PUBLIC}/registration`, async ({ request }) => {
        sent.push((await request.json()) as Register);
        return answer();
      }),
    ); // prettier-ignore
    const page = renderPage('/e/demo-fest');
    await userEvent.click(await screen.findByRole('button', { name: 'Register' }));
    return page;
  }
  const result = (registered: Registered) => () => HttpResponse.json(registered);

  it('asks what is missing, and then sends exactly what was chosen', async () => {
    await open(offer(), result({ status: 'check_email', code: null }));
    await userEvent.click(screen.getByRole('button', { name: 'Get my ticket' }));
    expect(screen.getByText('Write your name')).toBeVisible();
    expect(screen.getByText('Write your email address')).toBeVisible();
    expect(screen.getByText('Please answer this')).toBeVisible();
    expect(sent).toEqual([]);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByLabelText(/Early bird/)).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Your name'), 'Ben');
    await userEvent.type(screen.getByLabelText('Your email address'), 'ben@example.test');
    await userEvent.selectOptions(screen.getByLabelText('What do you eat?'), 'Jain');
    await userEvent.click(screen.getByRole('button', { name: 'Get my ticket' }));
    expect(await screen.findByText(/we have sent a link to ben@example.test/)).toBeVisible();
    expect(sent).toEqual([
      {
        ticketTypeId: 'a'.repeat(24),
        name: 'Ben',
        email: 'ben@example.test',
        answers: { food: 'Jain' },
        wantsNews: false,
        canWait: false,
      },
    ]);
  });

  it('puts somebody on the waiting list when they want that', async () => {
    await open(offer({ questions: [] }), result({ status: 'waiting', code: null }));
    await userEvent.type(screen.getByLabelText('Your name'), 'Ben');
    await userEvent.type(screen.getByLabelText('Your email address'), 'ben@example.test');
    await userEvent.click(screen.getByLabelText(/Workshop/));
    await userEvent.click(screen.getByRole('button', { name: 'Wait for a place' }));
    expect(await screen.findByText(/^You are on the waiting list/)).toBeVisible();
    expect(sent[0]).toMatchObject({ ticketTypeId: 'b'.repeat(24), canWait: true });
  });

  it('shows the ticket at once when no email can be sent, and a full one cannot be chosen', async () => {
    server.use(http.get(`${API_URL}/public/tickets/${CODE}`, () => HttpResponse.json(ticket())));
    const page = await open(offer({ questions: [], canWait: false }), result({ status: 'confirmed', code: CODE })); // prettier-ignore
    expect(screen.getByLabelText(/Workshop/)).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Your name'), 'Ben');
    await userEvent.type(screen.getByLabelText('Your email address'), 'ben@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Get my ticket' }));
    expect(
      await screen.findByRole('img', { name: 'The code of the ticket for Ben' }),
    ).toBeVisible();
    expect(page.path()).toBe(`/ticket/${CODE}`);
  });

  it('keeps what was typed when the last place has just gone', async () => {
    const detail = 'All places are taken.';
    await open(offer({ questions: [] }), () => HttpResponse.json(problem(409, detail), { status: 409 }));
    await userEvent.type(screen.getByLabelText('Your name'), 'Ben');
    await userEvent.type(screen.getByLabelText('Your email address'), 'ben@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Get my ticket' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(detail);
    expect(screen.getByLabelText('Your name')).toHaveValue('Ben');
  }); // prettier-ignore
});

const ticket = (changes: Partial<Ticket> = {}): Ticket => ({
  code: CODE,
  name: 'Ben',
  ticketType: 'Visitor',
  status: 'confirmed',
  heldUntil: null,
  pricePaise: 0,
  checkedInAt: null,
  event: {
    name: 'Demo Fest',
    slug: 'demo-fest',
    timezone: 'Asia/Kolkata',
    startsAt: '2027-03-01T03:30:00.000Z',
    endsAt: '2027-03-02T12:30:00.000Z',
  },
  ...changes,
});

describe('the ticket', () => {
  let now: Ticket;
  let calls: string[];
  beforeEach(() => {
    calls = [];
    vi.stubEnv('VITE_API_URL', API_URL);
  });
  function open(given: Ticket) {
    now = given;
    server.use(
      http.get(`${API_URL}/public/tickets/${CODE}`, () => HttpResponse.json(now)),
      http.post(`${API_URL}/public/tickets/${CODE}/:what`, ({ params }) => {
        calls.push(String(params['what']));
        now = ticket({ status: params['what'] === 'confirm' ? 'confirmed' : 'cancelled' });
        return HttpResponse.json(now);
      }),
    );
    renderPage(`/ticket/${CODE}`);
  }

  it('is confirmed by a click and not by opening the link', async () => {
    open(ticket({ status: 'unconfirmed', heldUntil: '2027-01-01T10:30:00.000Z' }));
    expect(await screen.findByText(/held until 16:00 on Friday 1 January/)).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
    expect(calls).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Yes, I confirm my place' }));
    expect(await screen.findByRole('img')).toBeVisible();
    expect(calls).toEqual(['confirm']);
  });

  it('has a code that a scanner can read', async () => {
    open(ticket());
    const image = await screen.findByRole('img', { name: 'The code of the ticket for Ben' });
    const size = Number(image.getAttribute('viewBox')?.split(' ')[2]);
    // Draws it as a camera would see it, eight pixels for each square
    const [scale, width] = [8, size * 8];
    const data = new Uint8ClampedArray(width * width * 4).fill(255);
    const path = image.querySelector('path')?.getAttribute('d') ?? '';
    for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      for (let row = 0; row < scale; row += 1) {
        for (let column = 0; column < scale; column += 1) {
          const pixel = ((Number(y) * scale + row) * width + Number(x) * scale + column) * 4;
          data.fill(0, pixel, pixel + 3);
        }
      }
    }
    expect(decodeQR({ width, height: width, data })).toBe(
      `${window.location.origin}/ticket/${CODE}`,
    );
  });

  it('can be given back after a question', async () => {
    open(ticket());
    await userEvent.click(await screen.findByRole('button', { name: 'I cannot come' }));
    await userEvent.click(screen.getByRole('button', { name: 'Give it back' }));
    expect(await screen.findByText(/It is not valid any more/)).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it.each<[Partial<Ticket>, RegExp]>([
    [{ status: 'waiting' }, /You are on the waiting list/],
    [{ status: 'expired' }, /went to somebody else/],
    [{ checkedInAt: '2027-03-01T04:00:00.000Z' }, /Used on Monday 1 March at 09:30/],
  ])('says how it stands: %o', async (changes, text) => {
    open(ticket(changes));
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'I cannot come' })).toBeNull();
  });
});

describe('paying', () => {
  type Form = { order_id: string; amount: number; handler: () => void; modal: { ondismiss: () => void } };
  let form: Form | null;
  let now: Ticket;
  let checks: number;
  beforeEach(() => {
    vi.stubEnv('VITE_API_URL', API_URL);
    [form, checks] = [null, 0];
    now = ticket({ status: 'unpaid', pricePaise: 29_900, heldUntil: '2099-01-01T10:30:00.000Z' });
    vi.stubGlobal('Razorpay', class {
      constructor(options: Form) {
        form = options;
      }
      open = () => undefined;
    });
    // jsdom loads no scripts, so this one is there at once
    vi.spyOn(document.head, 'append').mockImplementation((script) => {
      (script as HTMLScriptElement).onload?.(new Event('load'));
    });
    server.use(
      http.get(`${API_URL}/public/tickets/${CODE}`, () => HttpResponse.json(now)),
      http.post(`${API_URL}/public/tickets/${CODE}/pay`, () =>
        HttpResponse.json({
          provider: 'razorpay', keyId: 'rzp_test_1', orderId: 'order_1', amountPaise: 29_900, description: 'Ticket for Demo Fest',
          organization: 'Robotics Club', name: 'Ben', email: null, until: '2099-01-01T10:30:00.000Z',
        }),
      ),
      http.post(`${API_URL}/public/tickets/${CODE}/check`, () => {
        checks += 1;
        if (checks > 1) now = ticket();
        return HttpResponse.json(now);
      }),
    );
  });

  it('shows the ticket when our server knows about the money, and not when the form says so', async () => {
    renderPage(`/ticket/${CODE}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Pay ₹299' }));
    await waitFor(() => expect(form).toMatchObject({ key: 'rzp_test_1', order_id: 'order_1', amount: 29_900 }));
    form?.handler();
    expect(await screen.findByText('Checking your payment…')).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pay ₹299' })).toBeNull();
    expect(await screen.findByRole('img', { name: /ticket for Ben/ }, { timeout: 5000 })).toBeVisible();
  });

  it('can be tried again after the form was closed', async () => {
    renderPage(`/ticket/${CODE}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Pay ₹299' }));
    await waitFor(() => expect(form).not.toBeNull());
    form?.modal.ondismiss();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pay ₹299' })).toBeEnabled());
    expect(checks).toBe(0);
  });
}); // prettier-ignore

describe('the page of the organisers', () => {
  const ORG = `${API_URL}/orgs/${org().id}`;
  const EVENT = `${ORG}/events/${event.id}`;
  const type: TicketType = { id: 'a'.repeat(24), name: 'Visitor', description: '', limit: 50, isOpen: true, closesAt: null, pricePaise: 29_900, taken: 48, waiting: 2, version: 4 }; // prettier-ignore
  const ben: Registration = {
    id: 'd'.repeat(24), code: CODE, name: 'Ben', email: 'ben@example.test', ticketType: 'Visitor', status: 'confirmed',
    answers: [{ question: 'Food?', answer: '=Jain' }], wantsNews: false, paidPaise: 29_900, refundedPaise: 9900, mail: 'failed', personId: 'e'.repeat(24), checkedInAt: null, createdAt: at,
  }; // prettier-ignore
  let sent: [string, unknown][];
  let questions: Question[];
  beforeEach(() => {
    sent = [];
    questions = [];
  });
  const note = (what: string, answer: object | null, status = 200) => async ({ request }: { request: Request }) => {
    const text = await request.text();
    sent.push([what, text ? JSON.parse(text) : null]);
    return answer ? HttpResponse.json(answer, { status }) : new HttpResponse(null, { status: 204 });
  }; // prettier-ignore
  function open() {
    server.use(
      http.get(ORG, () => HttpResponse.json(org())),
      http.get(EVENT, () => HttpResponse.json(event)),
      http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
      http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
      http.get(`${ORG}/messages/status`, () =>
        HttpResponse.json({ email: false, phone: false, payments: false }),
      ),
      http.get(`${EVENT}/ticket-types`, () => HttpResponse.json({ data: [type] })),
      http.get(`${EVENT}/registration-form`, () => HttpResponse.json({ questions })),
      http.get(`${EVENT}/registrations`, ({ request }) => {
        const query = new URL(request.url).searchParams;
        sent.push(['list', `${query.get('q') ?? ''}/${query.get('status') ?? ''}`]);
        return HttpResponse.json({ data: [ben], nextCursor: null });
      }),
      http.post(`${EVENT}/ticket-types`, note('add type', type, 201)),
      http.patch(`${EVENT}/ticket-types/${type.id}`, note('change type', type)),
      http.patch(`${EVENT}/registration-form`, note('form', { questions: [] })),
      http.post(`${EVENT}/registrations`, note('add guest', ben, 201)),
      http.post(`${ORG}/registrations/${ben.id}/cancel`, note('cancel', null)),
    );
    renderPage(`/app/orgs/${org().id}/events/${event.id}/tickets`);
  }

  it('shows how many are left, and opens, closes and adds tickets', async () => {
    open();
    expect(await screen.findByText('₹299, 48 of 50 given out, 2 waiting')).toBeVisible();
    expect(screen.getByText(/No email service is connected/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Close: Visitor' }));
    await userEvent.type(screen.getByLabelText('Name of the ticket'), 'Press');
    await userEvent.type(screen.getByLabelText('Places'), 'ten');
    expect(screen.getByRole('button', { name: 'Add ticket' })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText('Places'));
    await userEvent.type(screen.getByLabelText('Places'), '10');
    await userEvent.type(screen.getByLabelText('Price in ₹'), '199.5');
    await userEvent.click(screen.getByRole('button', { name: 'Add ticket' }));
    await waitFor(() => expect(sent.filter(([what]) => what !== 'list')).toEqual([
      ['change type', { version: 4, isOpen: false }],
      ['add type', { name: 'Press', description: '', limit: 10, pricePaise: 19_950 }],
    ])); // prettier-ignore
  });

  it('builds the form without code', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a question' }));
    const save = screen.getByRole('button', { name: 'Save questions' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Question 1'), 'What do you eat?');
    await userEvent.selectOptions(screen.getByLabelText('Answer'), 'One of several answers');
    await userEvent.type(screen.getByLabelText(/^Answers to choose from/), 'Veg{Enter}{Enter}');
    expect(screen.getByText('Give at least two different answers to choose from')).toBeVisible();
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^Answers to choose from/), 'Jain');
    await userEvent.click(screen.getByLabelText('It has to be answered'));
    await userEvent.click(save);
    await waitFor(() => expect(sent.find(([what]) => what === 'form')?.[1]).toMatchObject({
      questions: [{ label: 'What do you eat?', kind: 'choice', options: ['Veg', 'Jain'], isRequired: true }],
    })); // prettier-ignore
  });

  it('prepares a refund for what is left, and says who decides', async () => {
    let asked: unknown;
    open();
    server.use(
      http.get(ORG, () => HttpResponse.json(org({ role: 'organizer' }))),
      http.post(`${ORG}/proposals`, async ({ request }) => {
        asked = await request.json();
        const { action } = asked as { action: RefundTicket };
        return HttpResponse.json({
          id: 'f'.repeat(24), eventId: event.id, action, reason: 'Ill', hash: 'a'.repeat(64), status: 'pending',
          preview: { kind: 'payment.refund', name: 'Ben', ticket: 'Visitor', paidPaise: 29_900, refundedPaise: 9900, amountPaise: action.amountPaise, cancelTicket: true },
          history: [{ status: 'pending', at, by: { name: 'Asha', kind: 'person' } }], problem: null, expiresAt: '2099-01-01T00:00:00.000Z', replaces: null, replacedBy: null,
        });
      }),
    );
    expect(await screen.findByText(/₹299 paid · ₹99 given back/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Give money back: Ben' }));
    const amount = screen.getByLabelText('How much, in ₹');
    expect(amount).toHaveValue('200');
    await userEvent.clear(amount);
    await userEvent.type(amount, '200.01');
    expect(screen.getByText('Between ₹1 and ₹200')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Look at it first' })).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, '150.5');
    await userEvent.type(screen.getByLabelText('Why'), 'Ill');
    await userEvent.click(screen.getByRole('button', { name: 'Look at it first' }));
    const card = within(await screen.findByRole('article', { name: 'Suggested refund' }));
    expect(asked).toEqual({
      eventId: event.id,
      reason: 'Ill',
      action: { kind: 'payment.refund', registrationId: ben.id, amountPaise: 15_050, cancelTicket: true },
    });
    expect(card.getByText('₹150.50')).toBeVisible();
    expect(card.getByText('An owner or somebody from finance has to decide about this.')).toBeVisible();
    expect(card.queryByRole('button', { name: /^Give back/ })).toBeNull();
  }); // prettier-ignore

  it('has nothing to save before something was changed', async () => {
    questions = [
      { id: 'first', label: 'First time?', kind: 'yes_no', options: [], isRequired: true },
    ];
    open();
    expect(await screen.findByLabelText('Question 1')).toHaveValue('First time?');
    const save = screen.getByRole('button', { name: 'Save questions' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByLabelText('It has to be answered'));
    expect(save).toBeEnabled();
  });

  it('finds people, lets a guest in, takes a ticket away, and saves the list', async () => {
    open();
    const list = within(await screen.findByRole('list', { name: 'Registrations' }));
    expect(list.getByText('=Jain')).toBeVisible();
    expect(list.getByText(/The email could not be delivered/)).toBeVisible();
    await userEvent.type(screen.getByLabelText('Search by name or address'), 'be');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'Waiting');
    await waitFor(() => expect(sent).toContainEqual(['list', 'be/waiting']));

    await userEvent.type(screen.getByLabelText('Name of the guest'), 'Walk In');
    await userEvent.click(screen.getByRole('button', { name: 'Give a ticket' }));
    await waitFor(() => expect(sent).toContainEqual(['add guest', { ticketTypeId: type.id, name: 'Walk In', email: null }])); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Cancel: Ben' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the ticket' }));
    await waitFor(() => expect(sent).toContainEqual(['cancel', null]));

    let saved: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: (blob: Blob) => ((saved = blob), 'blob:x'),
      revokeObjectURL: () => undefined,
    })); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toBeDefined());
    const text = (await saved?.text()) ?? '';
    expect(text).toContain('"Name","Email","Ticket","Paid in ₹","Given back in ₹","Status","Checked in","Wants news","Registered","Food?"');
    // What somebody typed must not run as a formula in Excel
    expect(text).toContain(`"'=Jain"`);
  }); // prettier-ignore
});
