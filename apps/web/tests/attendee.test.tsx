import type { Certificate, MyDay, PublicSession, Ticket } from '@elswarm/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const CODE = 'Ab-_'.repeat(5) + 'xy';
const TICKET = `${API_URL}/public/tickets/${CODE}`;
beforeEach(() => void vi.stubEnv('VITE_API_URL', API_URL));
const failed = (status: number, detail: string) =>
  HttpResponse.json(problem(status, detail), { status });

describe('the day of somebody with a ticket', () => {
  const talk = (id: string, title: string, from: string, to: string): PublicSession => ({
    id: id.repeat(24),
    title,
    room: 'Hall A',
    startsAt: `2027-03-01T${from}:00.000Z`,
    endsAt: `2027-03-01T${to}:00.000Z`,
    isCancelled: false,
    people: [],
    audience: '',
  });
  const keynote = talk('a', 'Opening keynote', '03:30', '04:30');
  const workshop = talk('b', 'Robot workshop', '04:00', '05:00');
  const lunch = talk('c', 'Lunch', '05:00', '06:00');
  let day: MyDay;
  let sent: [string, unknown][];
  beforeEach(() => {
    sent = [];
    day = {
      sessions: [keynote, workshop, lunch],
      saved: [],
      calendar: `${API_URL}/calendar/${CODE}.ics`,
      canGiveFeedback: false,
      feedback: null,
      certificate: null,
    };
    const ticket: Ticket = {
      code: CODE, name: 'Ben', ticketType: 'Visitor', status: 'confirmed', heldUntil: null, pricePaise: 0, checkedInAt: null,
      event: { name: 'Demo Fest', slug: null, timezone: 'Asia/Kolkata', startsAt: event.startsAt, endsAt: event.endsAt },
    }; // prettier-ignore
    server.use(
      http.get(TICKET, () => HttpResponse.json(ticket)),
      http.get(`${TICKET}/team`, () => failed(404, 'There is no contest.')),
      http.get(`${TICKET}/day`, () => HttpResponse.json(day)),
      http.get(`${TICKET}/data`, () =>
        HttpResponse.json({ event: 'Demo Fest', organization: 'Robotics Club', registration: { name: 'Ben' }, payments: [], messages: [], calls: [] }),
      ),
      http.post(`${TICKET}/:what`, async ({ request, params }) => {
        const text = await request.text();
        const body: unknown = text ? JSON.parse(text) : null;
        sent.push([String(params['what']), body]);
        if (params['what'] === 'saved') day = { ...day, saved: (body as { sessionIds: string[] }).sessionIds };
        if (params['what'] === 'feedback') day = { ...day, feedback: body as MyDay['feedback'] };
        return new HttpResponse(null, { status: 204 });
      }),
    ); // prettier-ignore
  });

  it('is put together from the schedule, and says when two things are at the same time', async () => {
    renderPage(`/ticket/${CODE}`);
    const box = await screen.findByRole('checkbox', { name: /Opening keynote/ });
    // In the time of the event, which is not the time of the computer
    expect(screen.getByText(/09:00–10:00/)).toBeVisible();
    await userEvent.click(box);
    await waitFor(() => expect(sent).toEqual([['saved', { sessionIds: [keynote.id] }]]));
    // Now only what was chosen is there
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Choose more' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Robot workshop/ }));
    expect(await screen.findByText('At the same time as “Robot workshop”')).toBeVisible();
    expect(screen.getByText('At the same time as “Opening keynote”')).toBeVisible();
    // One that begins when the other ends is no clash
    await userEvent.click(screen.getByRole('checkbox', { name: /Lunch/ }));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(screen.getAllByText(/At the same time/)).toHaveLength(2);
    expect(screen.getByLabelText('Address of my calendar')).toHaveValue(day.calendar);
  });

  it('counts each click at once, however slow the internet is', async () => {
    server.use(
      http.post(`${TICKET}/saved`, async ({ request }) => {
        const { sessionIds } = (await request.json()) as { sessionIds: string[] };
        // The first one takes longest, so that it would arrive last
        await delay(sessionIds.length === 1 ? 300 : 10);
        sent.push(['saved', sessionIds.length]);
        day = { ...day, saved: sessionIds };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage(`/ticket/${CODE}`);
    const first = await screen.findByRole('checkbox', { name: /Opening keynote/ });
    fireEvent.click(first);
    expect(first).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Choose more' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Lunch/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Robot workshop/ }));
    const ticked = () => screen.getAllByRole('checkbox').filter((box) => (box as HTMLInputElement).checked); // prettier-ignore
    expect(ticked()).toHaveLength(3);
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map(([, count]) => count)).toEqual([1, 2, 3]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ticked()).toHaveLength(3);
  });

  it('goes back to what the server knows when a choice was not saved', async () => {
    server.use(http.post(`${TICKET}/saved`, () => failed(500, 'That did not work.'))); // prettier-ignore
    renderPage(`/ticket/${CODE}`);
    await userEvent.click(await screen.findByRole('checkbox', { name: /Lunch/ }));
    expect(await screen.findByText('That did not work.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Lunch/ })).not.toBeChecked());
  });

  it('says so when it cannot be loaded, and the ticket still works', async () => {
    server.use(http.get(`${TICKET}/day`, () => failed(400, 'Please try again.')));
    renderPage(`/ticket/${CODE}`);
    expect(await screen.findByText(/^Your schedule could not be loaded/)).toBeVisible();
    expect(screen.getByRole('img', { name: 'The code of the ticket for Ben' })).toBeVisible();
  });

  it('asks for stars only when the event has begun', async () => {
    renderPage(`/ticket/${CODE}`);
    await screen.findByRole('checkbox', { name: /Lunch/ });
    expect(screen.queryByText('How is it?')).toBeNull();
  });

  it('sends stars and a comment, and lets them be changed', async () => {
    day = { ...day, canGiveFeedback: true };
    renderPage(`/ticket/${CODE}`);
    const send = await screen.findByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    await userEvent.type(screen.getByLabelText(/^What should be better/), 'More water');
    await userEvent.click(send);
    await waitFor(() => expect(sent).toEqual([['feedback', { stars: 4, comment: 'More water' }]]));
    const change = await screen.findByRole('button', { name: 'Change my answer' });
    expect(change).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: '5 stars' }));
    expect(change).toBeEnabled();
  });

  it('gives a copy of everything, and deletes it only after a question', async () => {
    day = { ...day, certificate: 'ABCDEFGHJKLM' };
    renderPage(`/ticket/${CODE}`);
    expect(await screen.findByRole('link', { name: 'Open it' })).toHaveAttribute('href', '/certificate/ABCDEFGHJKLM'); // prettier-ignore
    let saved: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: (blob: Blob) => ((saved = blob), 'blob:x'),
      revokeObjectURL: () => undefined,
    })); // prettier-ignore
    await userEvent.click(screen.getByText('My data'));
    await userEvent.click(screen.getByRole('button', { name: 'Save a copy' }));
    await waitFor(() => expect(saved).toBeDefined());
    expect(JSON.parse((await saved?.text()) ?? '')).toMatchObject({
      registration: { name: 'Ben' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Delete my data' }));
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Delete everything' }));
    expect(await screen.findByText(/^Everything about you is deleted/)).toBeVisible();
    expect(sent).toEqual([['erase', null]]);
    // The ticket is not valid any more, so its code must not be there either
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('a certificate', () => {
  const certificate: Certificate = {
    code: 'ABCDEFGHJKLM', name: 'Ben Thomas', text: 'took part in', event: 'Demo Fest', organization: 'Robotics Club',
    timezone: 'Asia/Kolkata', startsAt: event.startsAt, endsAt: event.endsAt, issuedAt: event.endsAt,
  }; // prettier-ignore

  it('can be looked up by its code, as somebody types it', async () => {
    server.use(
      http.get(`${API_URL}/public/certificates/:code`, ({ params }) =>
        params['code'] === certificate.code
          ? HttpResponse.json(certificate)
          : failed(404, 'There is no such certificate.'),
      ),
    );
    renderPage('/certificate');
    const check = await screen.findByRole('button', { name: 'Check' });
    expect(check).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Code on the certificate'), 'abcd efgh jkl2');
    await userEvent.click(check);
    expect(await screen.findByRole('heading', { name: 'Not valid' })).toBeVisible();
    await userEvent.type(screen.getByLabelText('Code on the certificate'), 'abcd efgh jklm');
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    const paper = within(await screen.findByRole('article', { name: 'Certificate' }));
    expect(paper.getByText('Ben Thomas')).toBeVisible();
    expect(paper.getByText('ABCDEFGHJKLM')).toBeVisible();
    expect(screen.getByText(/This certificate is real/)).toBeVisible();
  });

  it('is not called made up when we only could not look', async () => {
    server.use(http.get(`${API_URL}/public/certificates/:code`, () => failed(400, 'Too many questions.'))); // prettier-ignore
    renderPage('/certificate/ABCDEFGHJKLM');
    expect(await screen.findByText('Too many questions.')).toBeVisible();
    expect(screen.queryByText('Not valid')).toBeNull();
  });
});

describe('after the event', () => {
  const address = `/app/orgs/${org().id}/events/${event.id}/afterwards`;
  const api = `${API_URL}/orgs/${org().id}`;
  const open = (numbers: object, role: 'owner' | 'viewer' = 'owner') => {
    const sent: unknown[] = [];
    server.use(
      http.get(api, () => HttpResponse.json(org({ role }))),
      http.get(`${api}/events/:id/feedback-numbers`, () => HttpResponse.json(numbers)),
      http.get(`${api}/events/:id/feedback`, () =>
        HttpResponse.json({ data: [{ id: 'f'.repeat(24), stars: 2, comment: 'Too loud', at: event.endsAt }, { id: 'e'.repeat(24), stars: 5, comment: '', at: event.endsAt }], nextCursor: null }),
      ),
      http.post(`${api}/events/:id/certificates`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ made: 2, total: 2, absent: 1 });
      }),
    ); // prettier-ignore
    renderPage(address);
    return sent;
  };

  it('shows what people say, and makes certificates for those who came', async () => {
    const sent = open({ answers: 2, byStars: [0, 1, 0, 0, 1], average: 3.5, certificates: 0 });
    expect(await screen.findByText('3.5')).toBeVisible();
    expect(screen.getByText('out of 5, from 2 answers')).toBeVisible();
    expect(await screen.findByText('Too loud')).toBeVisible();
    // An answer without words counts, but there is nothing to read
    expect(within(screen.getByRole('list', { name: 'Comments' })).getAllByRole('listitem')).toHaveLength(1); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Make certificates' }));
    expect(await screen.findByText(/2 made now, 2 in all\. 1 with a ticket did not come in/)).toBeVisible(); // prettier-ignore
    expect(sent).toEqual([{ text: 'took part in' }]);
  });

  it('invents no average when nobody has answered', async () => {
    open({ answers: 0, byStars: [0, 0, 0, 0, 0], average: null, certificates: 0 });
    expect(await screen.findByText(/^Nobody has answered yet/)).toBeVisible();
    expect(screen.queryByText(/out of 5/)).toBeNull();
  });

  it('is not for somebody who only looks', async () => {
    open({ answers: 0, byStars: [0, 0, 0, 0, 0], average: null, certificates: 0 }, 'viewer');
    expect(await screen.findByText('Only people who plan events can see this.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Make certificates' })).toBeNull();
  });
});
