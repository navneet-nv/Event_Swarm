import type { Issue, Live } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it } from 'vitest';
import { API_URL, event, org } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const id = (letter: string) => letter.repeat(24);
let live: Live;
let issues: Issue[];
let sent: [string, unknown][];
beforeEach(() => {
  sent = [];
  issues = [];
  live = {
    at: '2027-03-01T04:00:00.000Z',
    now: [{ id: id('a'), title: 'Opening keynote', startsAt: '2027-03-01T03:30:00.000Z', endsAt: '2027-03-01T04:30:00.000Z', room: 'Hall A', people: ['Maya'] }],
    next: [],
    problems: [
      { key: 'room:1', urgency: 'now', text: '“Git” has no room.', ask: 'Which rooms are free when “Git” is on?', page: '', seenBy: null },
      { key: 'call:1', urgency: 'soon', text: 'Dev did not answer.', ask: null, page: 'calls', seenBy: 'Ben' },
    ],
  }; // prettier-ignore
  const note = async (what: string, request: Request) => sent.push([what, await request.json()]);
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${EVENT}/live`, () => HttpResponse.json(live)),
    http.get(`${EVENT}/check-ins`, () => HttpResponse.json({ expected: 50, here: 12, byTicket: [], doubles: [] })),
    http.get(`${EVENT}/issues`, () => HttpResponse.json({ data: issues })),
    http.post(`${EVENT}/live/seen`, async ({ request }) => {
      await note('seen', request);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${EVENT}/issues`, async ({ request }) => {
      await note('report', request);
      issues = [{ id: id('b'), title: 'No light', place: 'Hall A', isUrgent: true, by: 'Asha', at: live.at, doneBy: null, doneAt: null }];
      return HttpResponse.json(issues[0], { status: 201 });
    }),
    http.patch(`${ORG}/issues/${id('b')}`, async ({ request }) => {
      await note('done', request);
      return HttpResponse.json(issues[0]);
    }),
    http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant: true, voice: false })),
  ); // prettier-ignore
});
const open = (page = 'live') => renderPage(`/app/orgs/${org().id}/events/${event.id}/${page}`);

it('shows the time at the event, what is on, and what needs somebody', async () => {
  open();
  // By the clock of the server, in the zone of the event
  expect(await screen.findByText('09:30')).toBeVisible();
  expect(await screen.findByText('12 of 50 are here')).toBeVisible();
  const now = within(screen.getByRole('region', { name: 'Now' }));
  expect(now.getByText('Opening keynote')).toBeVisible();
  expect(now.getByText('09:00–10:00 · Hall A')).toBeVisible();
  const problems = within(screen.getByRole('list', { name: 'Problems' }));
  expect(problems.getByText('Ben looks after it.')).toBeVisible();
  const ask = problems.getByRole('link', { name: 'Ask the assistant' });
  expect(ask.getAttribute('href')).toContain('/assistant?ask=Which%20rooms%20are%20free');
  await userEvent.click(problems.getByRole('button', { name: 'I look after it: “Git” has no room.' })); // prettier-ignore
  await waitFor(() => expect(sent).toEqual([['seen', { key: 'room:1' }]]));
});

it('takes a report in a few seconds, and lets somebody say that it is done', async () => {
  open();
  await userEvent.type(await screen.findByLabelText('What is wrong?'), 'No light');
  await userEvent.type(screen.getByLabelText(/^Where/), 'Hall A');
  await userEvent.click(screen.getByLabelText('Somebody has to come at once'));
  await userEvent.click(screen.getByRole('button', { name: 'Report' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Done: No light' }));
  await waitFor(() => expect(sent).toEqual([
    ['report', { title: 'No light', place: 'Hall A', isUrgent: true }],
    ['done', { isDone: true }],
  ])); // prettier-ignore
});

it('somebody who works at the door can only report', async () => {
  server.use(http.get(ORG, () => HttpResponse.json(org({ role: 'checkin' }))));
  open();
  expect(await screen.findByLabelText('What is wrong?')).toBeVisible();
  expect(screen.queryByText('What needs somebody')).toBeNull();
});

it('writes the question for the assistant down, and does not send it', async () => {
  open('assistant?ask=Which%20rooms%20are%20free%3F');
  expect(await screen.findByLabelText('Message')).toHaveValue('Which rooms are free?');
  expect(sent).toEqual([]);
});
