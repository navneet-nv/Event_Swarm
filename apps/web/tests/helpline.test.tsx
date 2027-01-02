import type { Article, Helpline, OpenQuestion, PublicEvent, Run, RunEvent } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const PUBLIC = `${API_URL}/public/events/demo-fest`;
const at = '2027-01-01T10:00:00.000Z';
const article: Article = {
  id: 'a'.repeat(24),
  title: 'Parking',
  text: 'Behind the gate.',
  version: 3,
};
const question: OpenQuestion = { id: 'b'.repeat(24), text: 'Is there a lift?', count: 4, at };
let saved: Helpline;
let articles: Article[];
let questions: OpenQuestion[];
let sent: unknown[];
beforeEach(() => {
  sessionStorage.clear();
  saved = { isOn: false, name: 'Helpline', greeting: 'Hello!', style: '', hasVoice: true };
  articles = [article];
  questions = [question];
  sent = [];
});

describe('setting up the helpline', () => {
  const note = (what: string) => async (request: Request) => {
    const text = await request.text();
    sent.push([what, text ? JSON.parse(text) : null]);
  };
  function serve() {
    server.use(
      http.get(ORG, () => HttpResponse.json(org())),
      http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant: false, voice: false })),
      http.get(EVENT, () => HttpResponse.json(event)),
      http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
      http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
      http.get(`${EVENT}/helpline`, () => HttpResponse.json(saved)),
      http.patch(`${EVENT}/helpline`, async ({ request }) => {
        saved = (await request.json()) as Helpline;
        return HttpResponse.json(saved);
      }),
      http.get(`${EVENT}/articles`, () => HttpResponse.json({ data: articles })),
      http.post(`${EVENT}/articles`, async ({ request }) => {
        await note('add')(request);
        return HttpResponse.json(article, { status: 201 });
      }),
      http.patch(`${EVENT}/articles/${article.id}`, async ({ request }) => {
        await note('change')(request);
        return HttpResponse.json(article);
      }),
      http.delete(`${EVENT}/articles/${article.id}`, () => {
        articles = [];
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(`${EVENT}/open-questions`, () => HttpResponse.json({ data: questions, nextCursor: null })),
      http.post(`${EVENT}/open-questions/${question.id}/answer`, async ({ request }) => {
        await note('answer')(request);
        questions = [];
        return HttpResponse.json(article, { status: 201 });
      }),
    );
    renderPage(`/app/orgs/${org().id}/events/${event.id}/helpline`);
  } // prettier-ignore

  it('saves its name and what it may do', async () => {
    serve();
    await userEvent.click(await screen.findByLabelText('Visitors can ask the helpline'));
    await userEvent.clear(screen.getByLabelText('Its name'));
    await userEvent.type(screen.getByLabelText('Its name'), 'Robo');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toMatchObject({ isOn: true, name: 'Robo', hasVoice: true }));
    expect(screen.getByText('It opens when the event is published.')).toBeVisible();
    expect(screen.getByText(/No AI model is connected/)).toBeVisible();
  });

  it('turns the answer to an open question into an article', async () => {
    serve();
    expect(await screen.findByText('Asked 4 times')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Answer: Is there a lift?' }));
    const row = within(screen.getByRole('button', { name: 'Save answer' }).closest('li') as HTMLElement);
    expect(row.getByLabelText('Question or title')).toHaveValue('Is there a lift?');
    await userEvent.type(row.getByLabelText('Answer'), 'Yes, at the back.');
    await userEvent.click(row.getByRole('button', { name: 'Save answer' }));
    expect(await screen.findByText('No open questions.')).toBeVisible();
    expect(sent).toEqual([['answer', { title: 'Is there a lift?', text: 'Yes, at the back.' }]]);
  }); // prettier-ignore

  it('adds, changes and deletes articles', async () => {
    serve();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit: Parking' }));
    const row = within(screen.getByRole('button', { name: 'Save article' }).closest('li') as HTMLElement);
    await userEvent.type(row.getByLabelText('Answer'), ' Free.');
    await userEvent.click(row.getByRole('button', { name: 'Save article' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual(['change', { title: 'Parking', text: 'Behind the gate. Free.', version: 3 }]);
    await userEvent.type(screen.getByLabelText('Question or title'), 'Food');
    await userEvent.type(screen.getByLabelText('Answer'), 'In the canteen.');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent[1]).toEqual(['add', { title: 'Food', text: 'In the canteen.' }]));
    await waitFor(() => expect(screen.getByLabelText('Answer')).toHaveValue(''));
    await userEvent.click(screen.getByRole('button', { name: 'Delete: Parking' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Behind the gate.')).toBeNull());
  }); // prettier-ignore
});

it('a visitor asks with a pass, and sees where the answer comes from', async () => {
  vi.stubEnv('VITE_API_URL', API_URL);
  const shown: PublicEvent = {
    slug: 'demo-fest',
    name: 'Demo Fest',
    about: '',
    timezone: 'Asia/Kolkata',
    startsAt: at,
    endsAt: at,
    sessions: [],
    helpline: { name: 'Robo', greeting: 'Hello! I am Robo.', hasVoice: false },
  };
  const run: Run = {
    id: 'c'.repeat(24),
    conversationId: 'd'.repeat(24),
    channel: 'text',
    text: 'Where can I park?',
    status: 'running',
    events: [],
    firstMs: null,
    createdAt: at,
  };
  const events: RunEvent[] = [
    { type: 'started', n: 1, at },
    { type: 'sources', n: 2, at, titles: ['Parking'] },
    { type: 'answer', n: 3, at, text: 'Behind the gate.' },
    { type: 'finished', n: 4, at, status: 'done', problem: null },
  ];
  let visits = 0;
  const passes: (string | null)[] = [];
  server.use(
    http.get(PUBLIC, () => HttpResponse.json(shown)),
    http.post(`${PUBLIC}/visits`, () => {
      visits += 1;
      const expiresAt = '2099-01-01T00:00:00.000Z';
      return HttpResponse.json({ visit: 'pass', expiresAt }, { status: 201 });
    }),
    http.post(`${PUBLIC}/runs`, ({ request }) => {
      passes.push(request.headers.get('x-visit'));
      return HttpResponse.json(run, { status: 201 });
    }),
    http.get(`${PUBLIC}/runs/${run.id}/events`, ({ request }) => {
      passes.push(request.headers.get('x-visit'));
      return new HttpResponse(events.map((one) => `data: ${JSON.stringify(one)}\n\n`).join(''));
    }),
  );
  renderPage('/e/demo-fest');
  const button = await screen.findByRole('button', { name: 'Ask a question' });
  expect(visits, 'nothing before somebody wants it').toBe(0);
  await userEvent.click(button);
  expect(await screen.findByText('Hello! I am Robo.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Talk' })).toBeNull();
  await userEvent.type(screen.getByLabelText('Message'), 'Where can I park?');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Behind the gate.')).toBeVisible();
  expect(screen.getByText('From: Parking')).toBeVisible();
  expect(passes).toEqual(['pass', 'pass']);
  expect(visits).toBe(1);
});
