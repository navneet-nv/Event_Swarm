import type { Role } from '@elswarm/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { expect, it } from 'vitest';
import { Frame } from '../src/app/Frame';
import { createApiClient } from '../src/lib/api-client';
import { ApiClientContext } from '../src/lib/api-client-context';
import { createQueryClient } from '../src/lib/query-client';
import { API_URL, event, org } from './helpers/fixtures';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const base = `/app/orgs/${org().id}`;
function open(address: string, role: Role, waiting = 0) {
  server.use(
    http.get(ORG, () => HttpResponse.json(org({ role }))),
    http.get(`${ORG}/events/${event.id}`, () => HttpResponse.json(event)),
    http.get(`${ORG}/events/${event.id}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${ORG}/events/${event.id}/sessions`, () =>
      HttpResponse.json({ data: [], nextCursor: null }),
    ),
    http.get(`${ORG}/proposals`, () =>
      HttpResponse.json({
        data: Array.from({ length: waiting }, () => proposal),
        nextCursor: null,
      }),
    ),
  );
  const api = createApiClient({ baseUrl: API_URL, getToken: () => Promise.resolve('t') });
  const router = createMemoryRouter(
    [
      {
        Component: Frame,
        children: [
          { path: '/app/orgs/:orgId', element: <p>all events</p> },
          { path: '/app/orgs/:orgId/events/:eventId', element: <p>the schedule</p> },
          { path: '/app/orgs/:orgId/events/:eventId/tickets', element: <p>the tickets</p> },
        ],
      },
    ],
    { initialEntries: [address] },
  );
  render(
    <ApiClientContext value={api}>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ApiClientContext>,
  );
}
const proposal = {
  id: 'a'.repeat(24),
  eventId: event.id,
  action: { kind: 'schedule.apply_changes', scheduleVersion: 1, changes: [{ do: 'delete', sessionId: 'b'.repeat(24) }] },
  preview: { kind: 'schedule.apply_changes', changes: [] },
  reason: '',
  hash: 'c'.repeat(64),
  status: 'pending',
  history: [],
  problem: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  replaces: null,
  replacedBy: null,
}; // prettier-ignore
const links = async () => {
  const menu = within(await screen.findByRole('navigation', { name: 'Menu' }));
  await menu.findByText('Robotics Club');
  return menu.getAllByRole('link').map(({ textContent }) => textContent);
};

it('shows each role what it can use, and how many suggestions wait', async () => {
  open(`${base}/events/${event.id}`, 'organizer', 2);
  expect(await screen.findByText('Waiting for a decision')).toHaveTextContent('2');
  await screen.findByText('Demo Fest');
  expect(await links()).toEqual([
    'Waiting for a decision2',
    ...['Demo Fest', 'Schedule', 'Assistant', 'Live', 'Import', 'History', 'Messages', 'Calls'],
    ...['Budget', 'Sponsors', 'Tickets', 'Check-in', 'Contest', 'Helpline', 'Talks', 'Afterwards'],
    ...['Robotics Club', 'Events', 'Approvals', 'People', 'Actions', 'All organisations'],
  ]);
});

it('is short for somebody who works at the door, and for somebody who only looks', async () => {
  open(`${base}/events/${event.id}`, 'checkin');
  await screen.findByText('Demo Fest');
  expect(await links()).toEqual(['Demo Fest', 'Schedule', 'Live', 'Check-in', 'Robotics Club', 'Events', 'All organisations']); // prettier-ignore
});

it('marks where somebody is, and closes on a phone when they have chosen', async () => {
  open(`${base}/events/${event.id}`, 'owner');
  const button = await screen.findByRole('button', { name: 'Menu' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByRole('link', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page');
  await userEvent.click(screen.getByRole('link', { name: 'Tickets' }));
  expect(await screen.findByText('the tickets')).toBeVisible();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('link', { name: 'Tickets' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Schedule' })).not.toHaveAttribute('aria-current');
}); // prettier-ignore

it('has no menu of an event outside of one', async () => {
  open(base, 'owner');
  expect(await links()).toEqual(['Robotics Club', 'Events', 'Approvals', 'People', 'Members', 'Actions', 'All organisations']); // prettier-ignore
});
