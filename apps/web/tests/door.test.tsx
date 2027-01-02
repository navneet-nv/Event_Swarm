import type { CheckIns, Door, DoorState, Guest, Scan, Scanned } from '@elswarm/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { codeIn, hashOf, judge, search } from '../src/features/door/door';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

// jsdom has no camera and no sound. The real ones are in tests/e2e/door.spec.ts
let see: (text: string) => void;
vi.mock('../src/features/door/Scanner', () => ({
  Scanner: ({ onText }: { onText: (text: string) => void }) => {
    see = onText;
    return <p>camera</p>;
  },
}));
const signal = vi.fn();
vi.mock('../src/features/door/signal', () => ({ createSignal: () => signal }));
vi.mock('../src/features/door/keep-page', () => ({ keepPage: () => Promise.resolve(true) }));

const KEY = `eld_${'a'.repeat(24)}_${'x'.repeat(43)}`;
const codes = { ben: 'B'.repeat(22), carl: 'C'.repeat(22), new: 'N'.repeat(22) };
const linkOf = (code: string) => `https://el.test/ticket/${code}`;
const guest = async (name: 'Ben' | 'Carl' | 'New', changes: Partial<Guest> = {}): Promise<Guest> => ({
  id: (name === 'Ben' ? '1' : name === 'Carl' ? '2' : '3').repeat(24),
  hash: await hashOf(codes[name.toLowerCase() as 'ben']),
  name,
  ticket: 'Visitor',
  status: 'confirmed',
  checkedInAt: null,
  ...changes,
}); // prettier-ignore

describe('what a phone decides by itself', () => {
  it.each([
    [linkOf(codes.ben), codes.ben],
    [codes.ben, codes.ben],
    ['https://example.test/', null],
    [`${codes.ben}?x=1`, null],
    ['upi://pay?pa=x', null],
  ])('%s is the ticket %s', (text, code) => {
    expect(codeIn(text)).toBe(code);
  });

  it('judges by what is in the list', async () => {
    const ben = await guest('Ben');
    expect(judge(ben)).toBe('ok');
    expect(judge({ ...ben, checkedInAt: '2027-01-01T10:00:00.000Z' })).toBe('again');
    expect(judge({ ...ben, status: 'cancelled' })).toBe('not_valid');
    expect(judge({ ...ben, status: 'unconfirmed' })).toBe('unconfirmed');
  });

  it('finds people by any part of their name, and only those with a ticket', async () => {
    const all = [
      await guest('Ben', { name: 'Ben Thomas' }),
      await guest('Carl', { name: 'Thomas Carl' }),
      await guest('New', { name: 'Thomas Gone', status: 'cancelled' }),
    ];
    expect(search(all, 'thom').map(({ name }) => name)).toEqual(['Ben Thomas', 'Thomas Carl']);
    expect(search(all, 'tho ben').map(({ name }) => name)).toEqual(['Ben Thomas']);
    expect(search(all, ' t ')).toEqual([]);
  });
});

describe('the phone at the door', () => {
  let guests: Guest[];
  let sent: Scan[];
  let asked: (string | null)[];
  let isOnline: boolean;
  let isLockedOut: boolean;
  let answer: (scan: Scan) => Promise<Scanned>;
  beforeEach(async () => {
    localStorage.clear();
    vi.stubEnv('VITE_API_URL', API_URL);
    guests = [await guest('Ben'), await guest('Carl')];
    [sent, asked, isOnline, isLockedOut] = [[], [], true, false];
    answer = ({ id, guestId, at }) => {
      const found = guests.find((one) => one.id === guestId);
      return Promise.resolve({ id, result: 'ok', guest: found ? { ...found, checkedInAt: at } : null });
    };
    const state = (): DoorState => ({
      door: 'Main gate',
      event: { id: event.id, name: 'Demo Fest', timezone: 'Asia/Kolkata' },
      expiresAt: '2099-01-01T00:00:00.000Z',
      guests,
      at: '2027-01-01T10:00:00.000Z',
    });
    const guard = (request: Request) => {
      if (!isOnline) return HttpResponse.error();
      if (request.headers.get('x-door') !== KEY || isLockedOut) {
        return HttpResponse.json(problem(401, 'This phone may not let people in any more.'), { status: 401 });
      }
      return null;
    };
    server.use(
      http.get(`${API_URL}/public/door`, ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('since'));
        return guard(request) ?? HttpResponse.json(state());
      }),
      http.post(`${API_URL}/public/door/scans`, async ({ request }) => {
        const refused = guard(request);
        if (refused) return refused;
        const { scans } = (await request.json()) as { scans: Scan[] };
        sent.push(...scans);
        return HttpResponse.json({ results: await Promise.all(scans.map((one) => answer(one))) });
      }),
    );
  }); // prettier-ignore
  function open(hash = `#${KEY}`) {
    window.history.replaceState(null, '', `/door${hash}`);
    renderPage('/door');
  }
  async function startScanning() {
    await userEvent.click(await screen.findByRole('button', { name: 'Start scanning' }));
  }
  const scan = async (code: string, result: string) => {
    act(() => see(linkOf(code)));
    return screen.findByRole('alertdialog', { name: result });
  };

  it('lets somebody in, and tells the server', async () => {
    open();
    await startScanning();
    // The key is not in the address any more, where somebody could read it
    expect(window.location.hash).toBe('');
    expect(screen.getByText(/0 of 2 are here\. Connected\./)).toBeVisible();
    expect(await scan(codes.ben, 'Welcome')).toHaveTextContent('Ben');
    expect(signal).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(/1 of 2 are here/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull(), { timeout: 3000 });
    await waitFor(() => expect(sent).toMatchObject([{ guestId: guests[0]?.id, code: null, wasLetIn: true }]), { timeout: 8000 }); // prettier-ignore
  });

  it('goes on without internet, also after it was closed, and sends everything later', async () => {
    open();
    await startScanning();
    isOnline = false;
    await scan(codes.ben, 'Welcome');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(screen.getByText(/No internet\. You can go on, 1 scan waits here\./)).toBeVisible(), { timeout: 8000 }); // prettier-ignore
    // The same ticket in the hand of somebody else
    act(() => see('something else'));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await scan(codes.ben, 'Used already')).toHaveTextContent(/First at \d\d:\d\d/);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await scan(codes.new, 'Not in the list')).toHaveTextContent('needs internet');
    expect(signal).toHaveBeenLastCalledWith(false);
    const saved = JSON.parse(localStorage.getItem('door') ?? '') as { queue: Scan[] };
    expect(saved.queue.map(({ wasLetIn }) => wasLetIn)).toEqual([true, false]);

    isOnline = true;
    await waitFor(() => expect(sent).toHaveLength(2), { timeout: 8000 });
    expect(sent.map(({ id }) => id)).toEqual(saved.queue.map(({ id }) => id));
  }, 30_000);

  it('opens again with what it had, without the link', async () => {
    const before = { key: KEY, door: 'Main gate', event: { id: event.id, name: 'Demo Fest', timezone: 'Asia/Kolkata' }, expiresAt: '2099-01-01T00:00:00.000Z', at: '2027-01-01T09:00:00.000Z', guests, queue: [] }; // prettier-ignore
    localStorage.setItem('door', JSON.stringify(before));
    isOnline = false;
    open('');
    expect(await screen.findByText(/0 of 2 are here/)).toBeVisible();
    await startScanning();
    await scan(codes.carl, 'Welcome');
    isOnline = true;
    // Only what has changed is asked for
    await waitFor(() => expect(asked.at(-1)).toBe('2027-01-01T09:00:00.000Z'), { timeout: 8000 });
  }, 20_000);

  it('asks the server about a ticket that is too new for the list', async () => {
    const late = await guest('New');
    answer = ({ id, code }) => Promise.resolve({ id, result: code === codes.new ? 'ok' : 'unknown', guest: code === codes.new ? late : null }); // prettier-ignore
    open();
    await startScanning();
    expect(await scan(codes.new, 'Welcome')).toHaveTextContent('New');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await scan('Z'.repeat(22), 'Not a ticket');
  });

  it('warns when another door has let in the same ticket', async () => {
    answer = ({ id }) => Promise.resolve({ id, result: 'again', guest: { ...(guests[0] as Guest), checkedInAt: '2027-01-01T09:00:00.000Z' } }); // prettier-ignore
    open();
    await userEvent.type(await screen.findByLabelText('Name'), 'ben');
    await userEvent.click(screen.getByRole('button', { name: 'Let in: Ben' }));
    await screen.findByRole('alertdialog', { name: 'Welcome' });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Let in twice: Ben'), { timeout: 8000 }); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'I have told them' }));
    expect(screen.queryByRole('alert')).toBeNull();
  }, 20_000);

  it('forgets everything when its key was taken back', async () => {
    open();
    await screen.findByText(/0 of 2 are here/);
    expect(localStorage.getItem('door')).toContain('Ben');
    isLockedOut = true;
    expect(await screen.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent('may not let people in any more');
    expect(localStorage.getItem('door')).toBeNull();
    expect(screen.queryByLabelText('Name')).toBeNull();
  }, 20_000); // prettier-ignore

  it('says what to do when there is no key', async () => {
    open('');
    expect(
      await screen.findByText(/^Open the link that the organisers have given you/),
    ).toBeVisible();
  });
});

it('the organisers see who is here, give a phone its key once, and lock it out', async () => {
  const ORG = `${API_URL}/orgs/${org().id}`;
  const EVENT = `${ORG}/events/${event.id}`;
  const numbers: CheckIns = {
    expected: 50,
    here: 12,
    byTicket: [{ name: 'Visitor', expected: 40, here: 10 }, { name: 'Press', expected: 10, here: 2 }],
    doubles: [{ name: 'Ben', at: '2027-03-01T04:05:00.000Z', door: 'Side gate', firstAt: '2027-03-01T04:00:00.000Z' }],
  };
  let doors: Door[] = [];
  const gate: Door = { id: 'd'.repeat(24), name: 'Main gate', expiresAt: '2099-01-01T00:00:00.000Z', lastSeenAt: null, letIn: 0 };
  server.use(
    http.get(ORG, () => HttpResponse.json(org({ role: 'checkin' }))),
    http.get(EVENT, () => HttpResponse.json(event)),
    http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
    http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${EVENT}/check-ins`, () => HttpResponse.json(numbers)),
    http.get(`${EVENT}/doors`, () => HttpResponse.json({ data: doors })),
    http.post(`${EVENT}/doors`, () => {
      doors = [gate];
      return HttpResponse.json({ ...gate, key: KEY }, { status: 201 });
    }),
    http.delete(`${EVENT}/doors/${gate.id}`, () => {
      doors = [];
      return new HttpResponse(null, { status: 204 });
    }),
  );
  renderPage(`/app/orgs/${org().id}/events/${event.id}/check-in`);
  expect(await screen.findByText('12 of 50 are here')).toBeVisible();
  expect(screen.getByText('Press: 2 of 10')).toBeVisible();
  expect(screen.getByText('Ben: at 09:35 at “Side gate”, but already in since 09:30')).toBeVisible();
  await userEvent.type(screen.getByLabelText('Where will the phone be?'), 'Main gate');
  await userEvent.click(screen.getByRole('button', { name: 'Add a phone' }));
  expect(await screen.findByRole('img', { name: 'The link for Main gate' })).toBeVisible();
  const list = within(await screen.findByRole('list', { name: 'Phones' }));
  expect(list.getByText('0 let in. Not opened yet.')).toBeVisible();
  await userEvent.click(list.getByRole('button', { name: 'Lock out: Main gate' }));
  await userEvent.click(screen.getByRole('button', { name: 'Lock it out' }));
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Phones' })).toBeNull());
}); // prettier-ignore
