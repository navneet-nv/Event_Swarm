import type { Call, CallList, CreateProposal, Proposal, VoiceOut } from '@elswarm/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startSound } from '../src/features/assistant/voice/sound';
import { API_URL, event, org, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

vi.mock('../src/features/assistant/voice/sound', () => ({ startSound: vi.fn() }));

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const at = '2027-01-01T10:00:00.000Z';
const ID = 'f'.repeat(24);
const maya = { personId: 'c'.repeat(24), name: 'Maya', part: 'speaker' as const };
const sessions = [session({ people: [maya] })];
const list = (changes: Partial<CallList> = {}): CallList => ({
  id: '9'.repeat(24),
  say: 'We start at ten.',
  question: 'Is that fine?',
  status: 'finished',
  counts: { waiting: 0, dialing: 0, ringing: 0, talking: 0, done: 2, no_answer: 1, failed: 0, unknown: 0, cancelled: 1 },
  results: { yes: 1, no: 1, other: 0, later: 0, wrong_person: 0, voicemail: 0, no_more_calls: 0 },
  createdAt: at,
  ...changes,
}); // prettier-ignore
const call = (changes: Partial<Call>): Call => ({
  id: '8'.repeat(24),
  name: 'Maya',
  status: 'done',
  result: 'yes',
  note: 'Needs a microphone.',
  seconds: 31,
  problem: null,
  ...changes,
});

let asked: CreateProposal[];
let lists: CallList[];
let calls: Call[];
let hasPhone: boolean;
let status: Proposal['status'];
beforeEach(() => {
  asked = [];
  lists = [];
  calls = [];
  hasPhone = true;
  status = 'pending';
});
function proposal(): Proposal {
  const action = asked[0]?.action;
  if (action?.kind !== 'phone.start_calls') throw new Error('Not a call');
  return {
    id: ID,
    eventId: event.id,
    action,
    preview: {
      kind: action.kind,
      language: action.language,
      people: [{ name: 'Maya', number: '+91 … 3210' }],
      withoutNumber: ['Carl'],
      refused: 1,
      question: action.question,
      opening: `Hello Maya! This is an AI assistant. ${action.say}`,
    },
    reason: '',
    hash: 'a'.repeat(64),
    status,
    history: [{ status: 'pending', at, by: { name: 'Asha', kind: 'person' } }],
    problem: null,
    expiresAt: '2099-01-01T00:00:00.000Z',
    replaces: null,
    replacedBy: null,
  };
}
function serve() {
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: sessions, nextCursor: null })),
    http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant: true, voice: true })),
    http.get(`${ORG}/messages/status`, () =>
      HttpResponse.json({ email: false, phone: hasPhone, payments: false }),
    ),
    http.get(`${EVENT}/call-lists`, () => HttpResponse.json({ data: lists, nextCursor: null })),
    http.get(`${ORG}/call-lists/${list().id}/calls`, () => HttpResponse.json({ data: calls })),
    http.post(`${ORG}/proposals`, async ({ request }) => {
      asked.push((await request.json()) as CreateProposal);
      return HttpResponse.json(proposal());
    }),
    http.get(`${ORG}/proposals/${ID}`, () => HttpResponse.json(proposal())),
    http.post(`${ORG}/proposals/${ID}/approve`, () => {
      status = 'done';
      lists = [list({ status: 'calling' })];
      calls = [call({ status: 'talking', result: null, note: null, seconds: null })];
      return HttpResponse.json(proposal());
    }),
    http.post(`${ORG}/proposals/${ID}/practice`, () =>
      HttpResponse.json({ path: '/voice/practice', sampleRate: 24_000 }),
    ),
  );
  renderPage(`/app/orgs/${org().id}/events/${event.id}/calls`);
}
async function prepare() {
  await userEvent.type(await screen.findByLabelText('What should they know?'), 'We start at ten.');
  await userEvent.type(screen.getByLabelText(/^What should they answer/), 'Is that fine?');
  const look = screen.getByRole('button', { name: 'Look at it before anybody is called' });
  // Nobody is chosen at first
  expect(look).toBeDisabled();
  await userEvent.click(screen.getByLabelText('09:00 Opening keynote (1)'));
  await userEvent.click(look);
  return within(await screen.findByRole('article', { name: 'Suggested calls' }));
}

describe('calling people', () => {
  it('shows who is called and what they hear, and follows the call after the approval', async () => {
    serve();
    const card = await prepare();
    expect(asked[0]?.action).toEqual({
      kind: 'phone.start_calls',
      say: 'We start at ten.',
      question: 'Is that fine?',
      language: 'en',
      personIds: [maya.personId],
    });
    expect(card.getByText(/Maya \(\+91 … 3210\)/)).toBeVisible();
    expect(card.getByText(/so not called: Carl/)).toBeVisible();
    expect(card.getByText(/they do not want calls: 1/)).toBeVisible();
    expect(card.getByText('Hello Maya! This is an AI assistant. We start at ten.')).toBeVisible();
    await userEvent.click(card.getByRole('button', { name: 'Call 1 person' }));
    expect(await screen.findByText('Calling…')).toBeVisible();
    expect(await screen.findByText('Talking')).toBeVisible();
  });

  it('can be practised first', async () => {
    const sound = { play: vi.fn(), clear: vi.fn(), stop: vi.fn() };
    vi.mocked(startSound).mockResolvedValue(sound);
    let socket: { onmessage: ((event: { data: string }) => void) | null } | null = null;
    let address = '';
    vi.stubGlobal(
      'WebSocket',
      class {
        static readonly OPEN = 1;
        readyState = 1;
        onmessage = null;
        constructor(to: string) {
          address = to;
          // eslint-disable-next-line @typescript-eslint/no-this-alias -- the test is the other side
          socket = this;
        }
        send = vi.fn();
        close = vi.fn();
      },
    );
    const tell = (...messages: VoiceOut[]) =>
      act(() => {
        for (const message of messages) socket?.onmessage?.({ data: JSON.stringify(message) });
      });
    serve();
    const card = await prepare();
    await userEvent.click(await card.findByRole('button', { name: 'Practise it here first' }));
    await waitFor(() => expect(address).toBe('ws://api.test/api/v1/voice/practice'));
    tell(
      { type: 'ready', conversationId: null },
      { type: 'said', turn: 1, text: 'Hello Maya!' },
      { type: 'said', turn: 1, text: 'We start at ten.' },
      { type: 'heard', text: 'Yes, fine', isFinal: true },
      { type: 'result', result: 'yes', note: 'Needs a microphone.' },
      { type: 'said', turn: 2, text: 'Thank you!' },
      { type: 'end', reason: 'agent' },
    );
    const talk = within(card.getByRole('list', { name: 'The practised call' }));
    expect(talk.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      'The AI: Hello Maya! We start at ten.',
      'The person: Yes, fine',
      'The AI: Thank you!',
    ]);
    expect(card.getByText(/^Yes\. Needs a microphone\.$/)).toBeVisible();
    expect(card.getByRole('button', { name: 'Practise it here first' })).toBeVisible();
    expect(sound.stop).toHaveBeenCalled();
  });

  it('says what each person answered, and what was said', async () => {
    lists = [list()];
    calls = [
      call({}),
      call({ id: '7'.repeat(24), name: 'Ben', status: 'no_answer', result: null, note: null, seconds: null, problem: 'The line was busy.' }),
      call({ id: '6'.repeat(24), name: 'Carl', result: null, note: null }),
    ]; // prettier-ignore
    serve();
    server.use(
      http.get(`${ORG}/calls/${call({}).id}/talk`, () =>
        HttpResponse.json({ lines: [{ by: 'agent', text: 'Hello Maya!' }, { by: 'person', text: 'Yes' }] }),
      ),
    ); // prettier-ignore
    expect(await screen.findByText(/Talked to 2 of 4, 1 yes, 1 no, 2 not reached$/)).toBeVisible();
    const answers = within(
      await screen.findByRole('list', { name: 'Who answered “Is that fine?”' }),
    );
    const rows = answers.getAllByRole('listitem').map(({ textContent }) => textContent);
    expect(rows).toEqual([
      'MayaYesNeeds a microphone.What was said (31 s)',
      'BenNot reachedThe line was busy.',
      'CarlEnded without an answerWhat was said (31 s)',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'What was said: Maya' }));
    const talk = await screen.findByRole('list', { name: 'The call with Maya' });
    expect(talk).toHaveTextContent('The AI: Hello Maya!The person: Yes');
  });

  it('says so when no phone service is connected', async () => {
    hasPhone = false;
    serve();
    expect(await screen.findByText(/No phone service is connected/)).toBeVisible();
    expect(await screen.findByText('Nobody was called yet.')).toBeVisible();
  });
});
