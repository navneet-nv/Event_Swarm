import type { PublicEvent } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ADDRESS = `${API_URL}/public/events/demo-fest-4k2m`;
const shown: PublicEvent = {
  slug: 'demo-fest-4k2m',
  name: 'Demo Fest </script><b>x',
  about: 'Two days of robots.\n\nBring a laptop.',
  timezone: 'Asia/Kolkata',
  startsAt: '2027-02-28T18:30:00.000Z',
  endsAt: '2027-03-02T18:29:00.000Z',
  helpline: null,
  sessions: [
    {
      id: 'a'.repeat(24),
      title: 'Opening keynote',
      startsAt: '2027-03-01T03:30:00.000Z',
      endsAt: '2027-03-01T04:30:00.000Z',
      room: 'Hall A',
      people: [{ name: 'Dr. Maya Patel', part: 'speaker' }, { name: 'Ben', part: 'host' }],
      audience: 'all teams',
      isCancelled: false,
    },
    {
      id: 'b'.repeat(24),
      title: 'Old talk',
      startsAt: '2027-03-02T03:30:00.000Z',
      endsAt: '2027-03-02T04:30:00.000Z',
      room: null,
      people: [],
      audience: '',
      isCancelled: true,
    },
  ],
}; // prettier-ignore

it('a visitor sees the schedule in the time of the event, without signing in', async () => {
  vi.stubEnv('VITE_API_URL', API_URL);
  server.use(
    http.get(ADDRESS, ({ request }) => {
      expect(request.headers.get('authorization')).toBeNull();
      return HttpResponse.json(shown);
    }),
  );
  renderPage('/e/demo-fest-4k2m');
  expect(await screen.findByRole('heading', { level: 1, name: shown.name })).toBeVisible();
  const monday = within(screen.getByRole('region', { name: 'Monday 1 March' }));
  expect(monday.getByText('09:00–10:00')).toBeVisible();
  expect(monday.getByText('Dr. Maya Patel, Ben (host)')).toBeVisible();
  expect(monday.getByText('Hall A · for all teams')).toBeVisible();
  const tuesday = within(screen.getByRole('region', { name: 'Tuesday 2 March' }));
  expect(tuesday.getByText('cancelled')).toBeVisible();
  await waitFor(() => expect(document.title).toBe(shown.name));
  // What a search engine reads, which no name can break out of
  const data = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '';
  expect(data).not.toContain('</script>');
  expect(JSON.parse(data)).toMatchObject({ '@type': 'Event', name: shown.name });
});

it('says it when there is no such event', async () => {
  vi.stubEnv('VITE_API_URL', API_URL);
  const reason = 'This event does not exist, or is not public.';
  server.use(http.get(ADDRESS, () => HttpResponse.json(problem(404, reason), { status: 404 })));
  renderPage('/e/demo-fest-4k2m');
  expect(await screen.findByRole('alert')).toBeVisible();
});

it('an organiser publishes with a warning, and gets the link', async () => {
  const ORG = `${API_URL}/orgs/${org().id}`;
  const sent: unknown[] = [];
  let now = { ...event };
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(`${ORG}/events/${event.id}`, () => HttpResponse.json(now)),
    http.get(`${ORG}/events/${event.id}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${ORG}/events/${event.id}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.patch(`${ORG}/events/${event.id}`, async ({ request }) => {
      const body = (await request.json()) as Partial<typeof now>;
      sent.push(body);
      now = { ...now, ...body, version: now.version + 1, slug: 'demo-fest-4k2m' };
      return HttpResponse.json(now);
    }),
  ); // prettier-ignore
  renderPage(`/app/orgs/${org().id}/events/${event.id}`);
  await userEvent.type(await screen.findByLabelText('About this event, for visitors'), 'Robots!');
  await userEvent.click(screen.getByRole('button', { name: 'Save text' }));
  await waitFor(() => expect(sent).toEqual([{ version: 1, about: 'Robots!' }]));
  await userEvent.click(await screen.findByRole('button', { name: 'Publish event' }));
  const question = within(await screen.findByRole('alertdialog'));
  expect(question.getByText(/names of the people in them/)).toBeVisible();
  await userEvent.click(question.getByRole('button', { name: 'Publish' }));
  expect(await screen.findByRole('link', { name: 'Open the public page' })).toHaveAttribute(
    'href',
    '/e/demo-fest-4k2m',
  );
  expect(sent[1]).toEqual({ version: 2, status: 'published' });
});
