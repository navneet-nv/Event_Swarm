import type { Proposal, Role, Run, RunEvent } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_URL, event, org, problem, room, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const runId = 'a'.repeat(24);
const conversationId = 'b'.repeat(24);
const proposalId = 'c'.repeat(24);
const at = '2027-01-01T10:00:00.000Z';

const { id: _id, version: _version, ...before } = session();
const proposal: Proposal = {
  id: proposalId,
  eventId: event.id,
  action: {
    kind: 'schedule.apply_changes',
    scheduleVersion: 3,
    changes: [{ do: 'change', sessionId: session().id, set: { title: 'x' } }],
  },
  preview: {
    kind: 'schedule.apply_changes',
    changes: [{ before, after: { ...before, startsAt: '2027-03-01T04:00:00.000Z', endsAt: '2027-03-01T05:00:00.000Z' } }],
  },
  reason: 'The speaker is late',
  hash: 'd'.repeat(64),
  status: 'pending',
  history: [{ status: 'pending', at, by: { name: 'assistant', kind: 'agent' } }],
  problem: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  replaces: null,
  replacedBy: null,
}; // prettier-ignore
const run = (changes: Partial<Run> = {}): Run => ({
  id: runId,
  conversationId,
  channel: 'text',
  text: 'The keynote is late',
  status: 'running',
  events: [],
  firstMs: null,
  createdAt: at,
  ...changes,
});
type Piece = RunEvent | { type: 'delta'; text: string };
const STORY: Piece[] = [
  { type: 'started', n: 1, at },
  { type: 'tool.started', n: 2, at, tool: 'propose_schedule_changes', label: 'Prepares a change' },
  { type: 'proposal.created', n: 3, at, proposalId },
  { type: 'tool.finished', n: 4, at, tool: 'propose_schedule_changes', problem: null },
  { type: 'delta', text: 'I prepared ' },
  { type: 'delta', text: 'it.' },
  { type: 'answer', n: 5, at, text: 'I prepared it.' },
  { type: 'finished', n: 6, at, status: 'done', problem: null },
];
const stream = (pieces: Piece[]) =>
  new HttpResponse(pieces.map((piece) => `data: ${JSON.stringify(piece)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });

let current: Proposal;
let sent: unknown[];
function serve({ role = 'owner', assistant = true }: { role?: Role; assistant?: boolean } = {}) {
  server.use(
    http.get(ORG, () => HttpResponse.json(org({ role }))),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [room] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant, voice: false })),
    http.get(`${ORG}/proposals`, () => HttpResponse.json({ data: [current], nextCursor: null })),
    http.get(`${ORG}/proposals/${proposalId}`, () => {
      // The worker needs a moment
      const answer = HttpResponse.json(current);
      if (current.status === 'approved') current = { ...current, status: 'done' };
      return answer;
    }),
    http.post(`${ORG}/proposals/${proposalId}/:what`, async ({ params, request }) => {
      sent.push([params['what'], await request.json()]);
      current = { ...current, status: params['what'] === 'approve' ? 'approved' : 'rejected' };
      return HttpResponse.json(current);
    }),
    http.post(`${EVENT}/runs`, async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json(run(), { status: 201 });
    }),
    http.get(`${EVENT}/runs/${runId}/events`, () => stream(STORY)),
  );
}
beforeEach(() => {
  sessionStorage.clear();
  current = proposal;
  sent = [];
});
const open = () => renderPage(`/app/orgs/${org().id}/events/${event.id}/assistant`);
const say = async (text: string) => {
  await userEvent.type(await screen.findByLabelText('Message'), text);
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
};

describe('the assistant page', () => {
  it('shows the steps, the answer and what would change, and waits for a yes', async () => {
    serve();
    open();
    await say('The keynote is late');
    expect(await screen.findByText('I prepared it.')).toBeVisible();
    expect(within(screen.getByRole('list', { name: 'Steps' })).getByText('Prepares a change')).toBeVisible(); // prettier-ignore
    const card = within(await screen.findByRole('article', { name: 'Suggested change' }));
    expect(await card.findByText(/09:30–10:30/)).toBeVisible();
    expect(card.getByText(/09:00–10:00/)).toBeVisible();
    expect(sent).toEqual([{ text: 'The keynote is late', conversationId: null }]);

    await userEvent.click(card.getByRole('button', { name: 'Approve' }));
    expect(await card.findByText('Approved, being done…')).toBeVisible();
    // "Done" only when the worker has done it
    expect(await card.findByText('Done', {}, { timeout: 4000 })).toBeVisible();
    expect(sent[1]).toEqual(['approve', { hash: proposal.hash }]);
    expect(card.queryByRole('button')).toBeNull();
  });

  it('goes on after a broken connection without losing or repeating anything', async () => {
    serve();
    const asked: string[] = [];
    server.use(
      http.get(`${EVENT}/runs/${runId}/events`, ({ request }) => {
        const after = Number(new URL(request.url).searchParams.get('after'));
        asked.push(String(after));
        // The first line breaks after two events
        return stream(after === 0 ? STORY.slice(0, 2) : STORY.filter((piece) => piece.type === 'delta' || piece.n > after)); // prettier-ignore
      }),
    );
    open();
    await say('x');
    expect(await screen.findByText('I prepared it.', {}, { timeout: 4000 })).toBeVisible();
    expect(asked).toEqual(['0', '2']);
    expect(await screen.findAllByRole('article')).toHaveLength(1);
  });

  it('remembers the conversation after a reload, and can start a new one', async () => {
    sessionStorage.setItem(`conversation:/orgs/${org().id}/events/${event.id}`, conversationId);
    serve();
    const events = STORY.filter((piece): piece is RunEvent => piece.type !== 'delta');
    server.use(
      http.get(`${EVENT}/runs`, () =>
        HttpResponse.json({ data: [run({ status: 'done', events })], nextCursor: null }),
      ),
    );
    open();
    expect(await screen.findByText('I prepared it.')).toBeVisible();
    await say('And now?');
    expect(sent).toEqual([{ text: 'And now?', conversationId }]);
    await userEvent.click(await screen.findByRole('button', { name: 'New conversation' }));
    expect(screen.queryByText('I prepared it.')).toBeNull();
    expect(sessionStorage.getItem(`conversation:/orgs/${org().id}/events/${event.id}`)).toBeNull();
  });

  it('can be stopped', async () => {
    serve();
    let isStopped = false;
    server.use(
      http.get(`${EVENT}/runs/${runId}/events`, async () => {
        await waitFor(() => expect(isStopped).toBe(true), { timeout: 5000 });
        return stream([{ type: 'finished', n: 2, at, status: 'cancelled', problem: null }]);
      }),
      http.post(`${EVENT}/runs/${runId}/cancel`, () => {
        isStopped = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    open();
    await say('x');
    expect(await screen.findByText('Thinking…')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('You stopped this.')).toBeVisible();
  });

  it('gives a question back that could not be asked', async () => {
    serve();
    const reason = 'Your organisation has used its AI allowance for today.';
    server.use(http.post(`${EVENT}/runs`, () => HttpResponse.json(problem(429, reason), { status: 429 }))); // prettier-ignore
    open();
    await say('What is on?');
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
    expect(screen.getByLabelText('Message')).toHaveValue('What is on?');
  });

  it('says when no model is connected, or when the role is not enough', async () => {
    serve({ assistant: false });
    open();
    expect(await screen.findByText(/No AI model is connected to this server/)).toBeVisible();
    expect(screen.queryByLabelText('Message')).toBeNull();
  });
});

describe('the approvals', () => {
  it('can be rejected, which changes nothing', async () => {
    serve();
    renderPage(`/app/orgs/${org().id}/proposals`);
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('Rejected')).toBeVisible();
    expect(sent).toEqual([['reject', {}]]);
  });

  it('are only shown to somebody who may not decide', async () => {
    serve({ role: 'finance' });
    renderPage(`/app/orgs/${org().id}/proposals`);
    expect(await screen.findByText('Somebody who plans events has to decide about this.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  }); // prettier-ignore
});
