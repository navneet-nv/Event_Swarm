import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_URL, event, org, problem, room, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const schedulePage = `/app/orgs/${org().id}/events/${event.id}`;
const page = <T,>(data: T[]) => HttpResponse.json({ data, nextCursor: null });
const refuse = (status: number, detail: string) =>
  HttpResponse.json(problem(status, detail), { status });

function serveSchedule({ role = 'owner' as const, sessions = [session()] } = {}) {
  server.use(
    http.get(ORG, () => HttpResponse.json(org({ role }))),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [room] })),
    http.get(`${EVENT}/sessions`, () => page(sessions)),
  );
}

describe('organisations', () => {
  it('starts empty, creates one and opens it', async () => {
    let sent: unknown;
    server.use(
      http.get(`${API_URL}/orgs`, () => HttpResponse.json({ data: [] })),
      http.post(`${API_URL}/orgs`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(org(), { status: 201 });
      }),
      http.get(ORG, () => HttpResponse.json(org())),
      http.get(`${ORG}/events`, () => page([])),
    );
    const { path } = renderPage('/app');
    await screen.findByText(/not in an organisation yet/);
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    expect(await screen.findByText('Give it a name')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Name of the organisation'), ' Robotics Club ');
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(path()).toBe(`/app/orgs/${org().id}`));
    expect(sent).toEqual({ name: 'Robotics Club' });
  });

  it('says so when one is not ours', async () => {
    server.use(http.get(ORG, () => refuse(404, 'Not found')));
    server.use(http.get(`${ORG}/events`, () => refuse(404, 'Not found')));
    renderPage(`/app/orgs/${org().id}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('you are not a member');
  });
});

describe('the schedule', () => {
  it('shows times of the event, not of this computer, under the right day', async () => {
    // 20:00 UTC is already the next day in India
    const late = session({
      id: 'f'.repeat(24),
      title: 'Night coding',
      startsAt: '2027-03-01T20:00:00.000Z',
      endsAt: '2027-03-01T21:00:00.000Z',
    });
    serveSchedule({ sessions: [session(), late] });
    renderPage(schedulePage);
    const first = await screen.findByRole('region', { name: 'Monday 1 March' });
    expect(within(first).getByText('09:00–10:00')).toBeVisible();
    const second = screen.getByRole('region', { name: 'Tuesday 2 March' });
    expect(within(second).getByText('01:30–02:30')).toBeVisible();
  });

  it('sends a session with the right moment, and past midnight to the next day', async () => {
    const sent: unknown[] = [];
    serveSchedule({ sessions: [] });
    server.use(
      http.post(`${EVENT}/sessions`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(session(), { status: 201 });
      }),
    );
    renderPage(schedulePage);
    await userEvent.type(await screen.findByLabelText('Title'), 'Night coding');
    await userEvent.type(screen.getByLabelText('From'), '23:00');
    await userEvent.type(screen.getByLabelText('To'), '00:30');
    await userEvent.selectOptions(screen.getByLabelText('Room'), 'Hall A');
    await userEvent.click(screen.getByRole('button', { name: 'Add session' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      title: 'Night coding',
      roomId: room.id,
      audience: '',
      people: [],
      status: 'published',
      startsAt: '2027-03-01T17:30:00.000Z',
      endsAt: '2027-03-01T19:00:00.000Z',
    });
  });

  it('shows why a booking was refused, and keeps what was typed', async () => {
    serveSchedule();
    const reason = 'Hall A is taken at that time by “Opening keynote”.';
    server.use(http.post(`${EVENT}/sessions`, () => refuse(409, reason)));
    renderPage(schedulePage);
    await userEvent.type(await screen.findByLabelText('Title'), 'Clash');
    await userEvent.type(screen.getByLabelText('From'), '09:30');
    await userEvent.type(screen.getByLabelText('To'), '10:30');
    await userEvent.click(screen.getByRole('button', { name: 'Add session' }));
    expect(await screen.findByText(reason)).toBeVisible();
    expect(screen.getByLabelText('Title')).toHaveValue('Clash');
  });

  it('sends the version it was looking at with a change', async () => {
    let sent: unknown;
    serveSchedule({ sessions: [session({ version: 7 })] });
    server.use(
      http.patch(`${EVENT}/sessions/${session().id}`, async ({ request }) => {
        sent = await request.json();
        return refuse(409, 'Somebody else changed this just now.');
      }),
    );
    renderPage(schedulePage);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel: Opening keynote' }));
    expect(await screen.findByText('Somebody else changed this just now.')).toBeVisible();
    expect(sent).toEqual({ version: 7, status: 'cancelled' });
  });

  it('gives a viewer nothing to change', async () => {
    serveSchedule();
    let wasAsked = false;
    server.use(
      http.get(ORG, () => {
        wasAsked = true;
        return HttpResponse.json(org({ role: 'viewer' }));
      }),
    );
    renderPage(schedulePage);
    await screen.findByText('Opening keynote');
    // The role is known by now, so a button would be there
    await waitFor(() => expect(wasAsked).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
