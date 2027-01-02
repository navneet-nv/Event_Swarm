import type { Run, VoiceOut } from '@elswarm/shared';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startSound, type Sound } from '../src/features/assistant/voice/sound';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

// jsdom has no microphone. The real one is in tests/e2e/voice.spec.ts
vi.mock('../src/features/assistant/voice/sound', () => ({ startSound: vi.fn() }));

const ORG = `${API_URL}/orgs/${org().id}`;
const EVENT = `${ORG}/events/${event.id}`;
const runId = 'a'.repeat(24);
const at = '2027-01-01T10:00:00.000Z';
const run: Run = {
  id: runId,
  conversationId: 'b'.repeat(24),
  channel: 'voice',
  text: 'When is the keynote?',
  status: 'done',
  events: [
    { type: 'answer', n: 1, at, text: 'At nine.' },
    { type: 'finished', n: 2, at, status: 'done', problem: null },
  ],
  firstMs: null,
  createdAt: at,
};

/** The line to the API, as the page sees it. */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: unknown[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  address: string;
  constructor(address: string) {
    this.address = address;
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
  }
  tell(...messages: VoiceOut[]) {
    act(() => {
      for (const message of messages) this.onmessage?.({ data: JSON.stringify(message) });
    });
  }
}
let sound: { [Name in keyof Sound]: ReturnType<typeof vi.fn> };
let speakInto: (data: string) => void;
let tickets: unknown[];
beforeEach(() => {
  sessionStorage.clear();
  FakeSocket.all = [];
  tickets = [];
  sound = { play: vi.fn(), clear: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.mocked(startSound).mockImplementation(({ onPiece }) => {
    speakInto = onPiece;
    return Promise.resolve(sound as unknown as Sound);
  });
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${ORG}/ai`, () => HttpResponse.json({ assistant: true, voice: true })),
    http.post(`${EVENT}/voice`, async ({ request }) => {
      tickets.push(await request.json());
      return HttpResponse.json({ path: '/voice/secret', sampleRate: 24_000 });
    }),
    http.get(`${EVENT}/runs/${runId}`, () => HttpResponse.json(run)),
    http.get(
      `${EVENT}/runs/${runId}/events`,
      () => new HttpResponse(run.events.map((one) => `data: ${JSON.stringify(one)}\n\n`).join('')),
    ),
  );
});

async function startTalk() {
  const page = renderPage(`/app/orgs/${org().id}/events/${event.id}/assistant`);
  await userEvent.click(await screen.findByRole('button', { name: 'Talk' }));
  await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  const [socket] = FakeSocket.all as [FakeSocket];
  return { page, socket };
}

describe('a talk', () => {
  it('sends sound, shows what was said, and plays the answer', async () => {
    const { socket } = await startTalk();
    expect(socket.address).toBe('ws://api.test/api/v1/voice/secret');
    expect(tickets).toEqual([{ conversationId: null, language: 'multi' }]);
    speakInto('early');
    socket.tell({ type: 'ready', conversationId: null }, { type: 'state', state: 'listening' });
    speakInto('AAAA');
    // Nothing is sent before the other side is ready
    expect(socket.sent).toEqual([{ type: 'audio', data: 'AAAA' }]);
    socket.tell({ type: 'heard', text: 'When is', isFinal: false });
    expect(screen.getByText('When is…')).toBeVisible();
    socket.tell(
      { type: 'heard', text: 'When is the keynote?', isFinal: true },
      { type: 'run', turn: 1, runId },
      { type: 'state', state: 'speaking' },
      { type: 'audio', turn: 1, data: 'AQID' },
      { type: 'latency', turn: 1, heard: 300, firstWord: 700, firstSound: 940 },
    );
    expect(await screen.findByText('At nine.')).toBeVisible();
    expect(screen.getByText('When is the keynote?')).toBeVisible();
    expect(sound.play).toHaveBeenCalledWith(1, 'AQID');
    expect(screen.getByText('Last answer after 0.9 seconds')).toBeVisible();
  });

  it('is quiet when the person speaks or presses the button', async () => {
    const { socket } = await startTalk();
    socket.tell({ type: 'ready', conversationId: null }, { type: 'state', state: 'speaking' });
    socket.tell({ type: 'clear', turn: 1 });
    expect(sound.clear).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Interrupt' }));
    expect(sound.clear).toHaveBeenCalledTimes(2);
    expect(socket.sent).toEqual([{ type: 'interrupt' }]);
  });

  it.each([
    ['ends it', 'End talk', { type: 'end' }],
    ['starts a new conversation', 'New conversation', { type: 'end' }],
  ])('lets go of the microphone when somebody %s', async (_label, button, last) => {
    const { socket } = await startTalk();
    socket.tell({ type: 'ready', conversationId: null }, { type: 'run', turn: 1, runId });
    await screen.findByText('At nine.');
    await userEvent.click(screen.getByRole('button', { name: button }));
    expect(sound.stop).toHaveBeenCalledTimes(1);
    expect(socket.sent.at(-1)).toEqual(last);
    expect(socket.readyState).toBe(3);
    expect(await screen.findByRole('button', { name: 'Talk' })).toBeVisible();
  });

  it('says why it is over', async () => {
    const { socket } = await startTalk();
    socket.tell({ type: 'ready', conversationId: null }, { type: 'end', reason: 'silence' });
    expect(screen.getByRole('alert')).toHaveTextContent('nobody said anything for a minute');
    expect(sound.stop).toHaveBeenCalled();
  });

  it('says it when the connection breaks', async () => {
    const { socket } = await startTalk();
    act(() => socket.onclose?.());
    expect(screen.getByRole('alert')).toHaveTextContent('The connection broke.');
    expect(sound.stop).toHaveBeenCalled();
  });

  it('does not ask the API when there is no microphone', async () => {
    vi.mocked(startSound).mockRejectedValue(new Error('There is no microphone on this device.'));
    renderPage(`/app/orgs/${org().id}/events/${event.id}/assistant`);
    await userEvent.click(await screen.findByRole('button', { name: 'Talk' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no microphone');
    expect(tickets).toEqual([]);
  });

  it('lets go of the microphone when the API refuses', async () => {
    server.use(http.post(`${EVENT}/voice`, () => HttpResponse.json(problem(503, 'Not connected'), { status: 503 }))); // prettier-ignore
    renderPage(`/app/orgs/${org().id}/events/${event.id}/assistant`);
    await userEvent.click(await screen.findByRole('button', { name: 'Talk' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not connected');
    expect(sound.stop).toHaveBeenCalledTimes(1);
  });
});
