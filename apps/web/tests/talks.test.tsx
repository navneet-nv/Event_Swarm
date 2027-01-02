import type { Run, Talk, TalkNumbers } from '@elswarm/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it } from 'vitest';
import { API_URL, event, org } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const at = '2027-01-01T10:00:00.000Z';
const talk: Talk = { id: 'a'.repeat(24), channel: 'voice', firstQuestion: 'Where can I park?', questions: 2, unanswered: 1, startedAt: at }; // prettier-ignore
const run: Run = {
  id: 'b'.repeat(24),
  conversationId: talk.id,
  channel: 'voice',
  text: 'Where can I park?',
  status: 'done',
  events: [
    { type: 'tool.started', n: 1, at, tool: 'search_articles', label: 'Looks it up' },
    { type: 'sources', n: 2, at, titles: ['Parking'] },
    { type: 'answer', n: 3, at, text: 'Behind the gate.' },
    { type: 'finished', n: 4, at, status: 'done', problem: null },
  ],
  firstMs: 840,
  createdAt: at,
};
let talks: Talk[];
let numbers: TalkNumbers;
beforeEach(() => {
  talks = [talk];
  numbers = { talks: 3, questions: 20, spoken: 5, unanswered: 2, failed: 0, typicalFirstMs: 840, slowFirstMs: 2100 }; // prettier-ignore
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${EVENT}/talks`, () => HttpResponse.json({ data: talks, nextCursor: null })),
    http.get(`${EVENT}/talk-numbers`, () => HttpResponse.json(numbers)),
    http.get(`${EVENT}/talks/${talk.id}`, () => HttpResponse.json({ data: [run] })),
    http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant: true, voice: true })),
  );
});
const open = (page: string) => renderPage(`/app/orgs/${org().id}/events/${event.id}/${page}`);

it('shows how the helpline does, and each talk with its steps and sources', async () => {
  open('talks');
  const value = async (name: string) => (await screen.findByText(name)).parentElement;
  expect(await value('Questions')).toHaveTextContent('Questions20in 3 talks');
  expect(await value('By itself')).toHaveTextContent('By itself90%2 passed on to you');
  expect(await value('Spoken')).toHaveTextContent('25%');
  expect(await value('First word after')).toHaveTextContent('0.8 s19 out of 20 within 2.1 s');
  expect(screen.getByText('1 not answered')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Read: Where can I park?' }));
  const list = within(await screen.findByRole('list', { name: 'Talk: Where can I park?' }));
  expect(list.getByText('Behind the gate.')).toBeVisible();
  expect(list.getByText('Looks it up. From: Parking. First word after 0.8 s')).toBeVisible();
});

it('shows no numbers when there is nothing to count', async () => {
  talks = [];
  numbers = { talks: 0, questions: 0, spoken: 0, unanswered: 0, failed: 0, typicalFirstMs: null, slowFirstMs: null }; // prettier-ignore
  open('talks');
  expect(await screen.findByText('Nobody has asked anything yet.')).toBeVisible();
  expect(screen.queryByText('Questions')).toBeNull();
});

it.each([
  ['https://api.test/api/v1/phone/incoming/x.y', /Under “A call comes in”/],
  [null, 'No voice is connected to this server, so nobody could be talked to.'],
])('explains how to connect a phone number: %s', async (address, text) => {
  server.use(
    http.get(`${EVENT}/helpline`, () => HttpResponse.json({ isOn: true, name: 'Robo', greeting: 'Hi', style: '', hasVoice: true })),
    http.get(`${EVENT}/helpline/phone`, () => HttpResponse.json({ address })),
    http.get(`${EVENT}/articles`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/open-questions`, () => HttpResponse.json({ data: [], nextCursor: null })),
  ); // prettier-ignore
  open('helpline');
  await userEvent.click(await screen.findByRole('button', { name: 'Connect a number' }));
  expect(await screen.findByText(text)).toBeVisible();
  if (address) expect(screen.getByLabelText('Address for the phone number')).toHaveValue(address);
});
