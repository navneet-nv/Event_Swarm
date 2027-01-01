import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_URL, event, org, person, problem, room, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const maya = person();
const refuse = (status: number, detail: string) =>
  HttpResponse.json(problem(status, detail), { status });

function serve(
  sessions = [session({ people: [{ personId: maya.id, name: maya.name, part: 'host' }] })],
) {
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [room] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: sessions, nextCursor: null })),
    http.get(`${ORG}/people`, ({ request }) => {
      const q = new URL(request.url).searchParams.get('q')?.toLowerCase() ?? '';
      const data = [maya].filter(({ name }) => name.toLowerCase().includes(q));
      return HttpResponse.json({ data, nextCursor: null });
    }),
  );
}
const schedule = `/app/orgs/${org().id}/events/${event.id}`;

describe('choosing people for a session', () => {
  it('finds somebody by typing and sends what they do', async () => {
    let sent: unknown;
    serve([]);
    server.use(
      http.post(`${EVENT}/sessions`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(session(), { status: 201 });
      }),
    );
    renderPage(schedule);
    await userEvent.type(await screen.findByLabelText('Title'), 'Panel');
    await userEvent.type(screen.getByLabelText('From'), '09:00');
    await userEvent.type(screen.getByLabelText('To'), '10:00');
    // Enter takes the first match and does not send the form
    await userEvent.type(screen.getByLabelText('Add a person'), 'maya');
    await screen.findByRole('list', { name: 'Matches' });
    await userEvent.keyboard('{Enter}');
    expect(sent).toBeUndefined();
    await userEvent.selectOptions(screen.getByLabelText('What Dr. Maya Patel does'), 'Judge');
    await userEvent.click(screen.getByRole('button', { name: 'Add session' }));
    await waitFor(() =>
      expect(sent).toMatchObject({ people: [{ personId: maya.id, part: 'judge' }] }),
    );
  });

  it('does not offer somebody who is in it already, and takes them out again', async () => {
    let sent: unknown;
    serve();
    server.use(
      http.patch(`${EVENT}/sessions/${session().id}`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(session());
      }),
    );
    renderPage(schedule);
    expect(await screen.findByText('Dr. Maya Patel (host)')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Edit: Opening keynote' }));
    const row = screen.getByRole('button', { name: 'Save session' }).closest('li');
    if (!row) throw new Error('no form');
    const form = within(row);
    expect(form.getByLabelText('From')).toHaveValue('09:00');
    await userEvent.type(form.getByLabelText('Add a person'), 'maya');
    const matches = await form.findByRole('list', { name: 'Matches' });
    expect(within(matches).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(form.getByRole('button', { name: 'Take out Dr. Maya Patel' }));
    await userEvent.click(form.getByRole('button', { name: 'Save session' }));
    await waitFor(() =>
      expect(sent).toMatchObject({ version: 1, people: [], title: 'Opening keynote' }),
    );
  });
});

describe('the people page', () => {
  it('searches, and shows why somebody cannot be deleted', async () => {
    serve();
    const reason = 'Dr. Maya Patel is in a session. Take them out of it first.';
    server.use(http.delete(`${ORG}/people/${maya.id}`, () => refuse(409, reason)));
    renderPage(`/app/orgs/${org().id}/people`);
    await screen.findByText('Dr. Maya Patel');
    await userEvent.click(screen.getByRole('button', { name: 'Delete Dr. Maya Patel' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(reason)).toBeVisible();
    await userEvent.type(screen.getByLabelText('Search by name or address'), 'zoe');
    expect(await screen.findByText('Nobody matches “zoe”.')).toBeVisible();
  });
});

describe('the history', () => {
  const VERSIONS = `${EVENT}/schedule/versions`;

  it('goes back to a version only for the schedule that is on the screen', async () => {
    let sent: unknown;
    serve();
    const { id: _id, version: _version, ...content } = session();
    server.use(
      http.get(VERSIONS, () =>
        HttpResponse.json({
          data: [
            {
              number: 2,
              at: '2027-01-02T10:00:00.000Z',
              by: 'Asha',
              summary: ['“A” added'],
              restoredFrom: null,
            },
          ],
          nextCursor: null,
        }),
      ),
      http.get(`${VERSIONS}/2`, () =>
        HttpResponse.json({ data: [{ sessionId: session().id, then: content, now: null }] }),
      ),
      http.post(`${VERSIONS}/2/restore`, async ({ request }) => {
        sent = await request.json();
        return refuse(409, 'Somebody else changed this just now.');
      }),
    );
    renderPage(`${schedule}/history`);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Compare with now: version 2' }),
    );
    expect(
      await screen.findByText(/Opening keynote · Monday 1 March, 09:00–10:00 · Hall A/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Go back to version 2' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Go back to it' }));
    expect(await screen.findByText('Somebody else changed this just now.')).toBeVisible();
    expect(sent).toEqual({ scheduleVersion: event.scheduleVersion });
  });
});
