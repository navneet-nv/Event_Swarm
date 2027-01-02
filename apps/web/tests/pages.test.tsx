import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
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
    http.get(`${EVENT}/checklist`, () => HttpResponse.json({ items: [] })),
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

describe('a new event', () => {
  const form = () => {
    const sent: [string, unknown][] = [];
    const answer = async ({ request }: { request: Request }) => {
      sent.push([new URL(request.url).pathname.split('/').at(-1) ?? '', await request.json()]);
      return HttpResponse.json(event, { status: 201 });
    };
    serveSchedule();
    server.use(
      http.get(`${ORG}/events`, () => page([])),
      http.post(`${ORG}/events`, answer),
      http.post(`${EVENT}/copy`, answer),
    );
    return sent;
  };
  const day = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });

  it('begins with nothing, or with the plan that was chosen', async () => {
    const sent = form();
    const { path } = renderPage(`/app/orgs/${org().id}`);
    await userEvent.type(await screen.findByLabelText('Name of the event'), 'Hack');
    await userEvent.clear(screen.getByLabelText('Time zone'));
    await userEvent.type(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
    day('First day', '2027-03-01');
    day('Last day', '2027-03-02');
    expect(screen.getByRole('radio', { name: /Nothing yet/ })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /A hackathon/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create event' }));
    await waitFor(() => expect(path()).toBe(schedulePage));
    expect(sent).toEqual([
      ['events', { name: 'Hack', timezone: 'Asia/Kolkata', startsAt: event.startsAt, endsAt: event.endsAt, template: 'hackathon' }],
    ]); // prettier-ignore
  });

  it('can be made from an old one', async () => {
    const sent = form();
    renderPage(schedulePage);
    await userEvent.click(await screen.findByText('Use it again for another event'));
    const make = screen.getByRole('button', { name: 'Make the new event' });
    expect(make).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Name of the new event'), 'Next year');
    day('Its first day', '2028-03-01');
    await userEvent.click(make);
    await waitFor(() =>
      expect(sent).toEqual([['copy', { name: 'Next year', firstDay: '2028-03-01' }]]),
    );
  });

  it('says what is left to do, and nothing when all is done', async () => {
    serveSchedule();
    const items = (isDone: boolean) => [
      { check: 'rooms', isDone: true, left: 0 },
      { check: 'places', isDone, left: isDone ? 0 : 3 },
      { check: 'tickets', isDone, left: 0 },
    ];
    let isDone = false;
    server.use(http.get(`${EVENT}/checklist`, () => HttpResponse.json({ items: items(isDone) })));
    renderPage(schedulePage);
    expect(await screen.findByText('1 of 3 done')).toBeVisible();
    expect(screen.getByText('Give 3 sessions a room')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open the registration' })).toHaveAttribute('href', `${schedulePage}/tickets`); // prettier-ignore
    cleanup();
    isDone = true;
    renderPage(schedulePage);
    await screen.findByText('Opening keynote');
    expect(screen.queryByText(/What is left to do/)).toBeNull();
  });
});

describe('the schedule', () => {
  it('finds ways for a late session, and prepares the one that was chosen', async () => {
    const soon = { startsAt: '2099-03-01T03:30:00.000Z', endsAt: '2099-03-01T04:30:00.000Z' };
    const keynote = session(soon);
    const lunch = session({ ...soon, id: '8'.repeat(24), title: 'Lunch', roomId: null });
    serveSchedule({ sessions: [keynote, lunch] });
    const sent: unknown[] = [];
    const after = { startsAt: '2099-03-01T04:00:00.000Z', endsAt: '2099-03-01T05:00:00.000Z', roomId: room.id }; // prettier-ignore
    const change = { sessionId: keynote.id, title: keynote.title, before: { ...soon, roomId: room.id }, after }; // prettier-ignore
    server.use(
      http.post(`${EVENT}/schedule/ways`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({
          scheduleVersion: 3,
          options: [{ aims: ['fewest', 'shortest'], changes: [change], delayMinutes: 30, roomChanges: 0, dayEndsAt: after.endsAt, affected: 2 }],
          unless: null,
        }); // prettier-ignore
      }),
      http.post(`${ORG}/proposals`, async ({ request }) => {
        sent.push(await request.json());
        return refuse(409, 'The schedule has changed since.');
      }),
    );
    renderPage(schedulePage);
    await userEvent.click(await screen.findByRole('button', { name: 'Late: Opening keynote' }));
    await userEvent.click(screen.getByText(/What must stay where it is/));
    await userEvent.click(screen.getByRole('checkbox', { name: '09:00 Lunch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Find ways' }));
    expect(await screen.findByText('Fewest changes · Shortest delay')).toBeVisible();
    expect(screen.getByText('1 session moves, 30 minutes later in all, the day ends at 10:30, 2 people have chosen one of them')).toBeVisible(); // prettier-ignore
    expect(sent).toEqual([{ sessionId: keynote.id, startsAt: after.startsAt, keep: [lunch.id] }]);
    await userEvent.click(screen.getByRole('button', { name: /^Prepare/ }));
    expect(await screen.findByText('The schedule has changed since.')).toBeVisible();
    expect(sent[1]).toEqual({
      eventId: event.id,
      action: { kind: 'schedule.apply_changes', scheduleVersion: 3, changes: [{ do: 'change', sessionId: keynote.id, set: after }] },
      reason: '“Opening keynote” is 30 minutes late.',
    }); // prettier-ignore
  });

  it('publishes all drafts of the version that was shown, and says why when it cannot', async () => {
    const draft = (letter: string) => session({ id: letter.repeat(24), status: 'draft', title: letter }); // prettier-ignore
    serveSchedule({ sessions: [session(), draft('a'), draft('b')] });
    let sent: unknown;
    server.use(
      http.post(`${EVENT}/schedule/publish`, async ({ request }) => {
        sent = await request.json();
        return refuse(409, 'Hall A is taken at that time by “a”.');
      }),
    );
    renderPage(schedulePage);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish all 2 drafts' }));
    expect(sent).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Publish them' }));
    expect(await screen.findByText(/^None was published\. Hall A is taken/)).toBeVisible();
    expect(sent).toEqual({ scheduleVersion: event.scheduleVersion });
  });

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
    // Only how to look at it
    expect(screen.getAllByRole('button').map((one) => one.textContent)).toEqual(['List', 'Board']);
  });
});
