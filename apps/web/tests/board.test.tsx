import type { Session } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clashOf,
  hoursOf,
  minutesOf,
  moved,
  placeOf,
  resized,
  toLanes,
} from '../src/features/events/board-places';
import { API_URL, event, org, problem, room, session } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ZONE = 'Asia/Kolkata';
const iso = (time: string) => new Date(`2027-03-01T${time}:00+05:30`).toISOString();
const maya = { personId: '9'.repeat(24), name: 'Maya', part: 'speaker' as const };
const make = (letter: string, from: string, to: string, changes: Partial<Session> = {}) =>
  session({
    id: letter.repeat(24),
    title: letter,
    startsAt: iso(from),
    endsAt: iso(to),
    ...changes,
  });

describe('places on the board', () => {
  it('are counted on the clocks of the event, also after midnight', () => {
    expect(minutesOf(iso('09:30'), '2027-03-01', ZONE)).toBe(570);
    expect(minutesOf('2027-03-01T20:00:00.000Z', '2027-03-01', ZONE)).toBe(25 * 60 + 30);
  });

  it('move as a whole, and never get shorter than a quarter of an hour', () => {
    const place = placeOf(make('a', '09:00', '10:00'));
    expect(moved(place, -30, null)).toEqual({ startsAt: iso('08:30'), endsAt: iso('09:30'), roomId: null }); // prettier-ignore
    expect(resized(place, 30).endsAt).toBe(iso('10:30'));
    expect(resized(place, -600).endsAt).toBe(iso('09:15'));
  });

  it('clash in the same room or with the same person, and not when one begins as the other ends', () => {
    const a = make('a', '09:00', '10:00', { people: [maya] });
    const inRoom = make('b', '10:00', '11:00');
    const withMaya = make('c', '12:00', '13:00', { roomId: null, people: [maya] });
    const gone = make('d', '14:00', '15:00', { status: 'cancelled' });
    const all = [a, inRoom, withMaya, gone];
    const at = (from: string, to: string, roomId: string | null = room.id) =>
      clashOf(all, a, { startsAt: iso(from), endsAt: iso(to), roomId });
    expect(at('09:00', '10:00')).toBeNull();
    expect(at('09:15', '10:15')).toEqual({ title: 'b', who: null });
    // No room cannot be taken
    expect(at('09:15', '10:15', null)).toBeNull();
    expect(at('12:30', '13:30', 'e'.repeat(24))).toEqual({ title: 'c', who: 'Maya' });
    expect(at('14:00', '15:00')).toBeNull();
  });

  it('share the width only while they overlap', () => {
    const lanes = toLanes([
      make('a', '09:00', '10:00'),
      make('b', '09:30', '11:00'),
      make('c', '10:00', '10:30'),
      make('d', '11:00', '12:00'),
    ]);
    const of = (letter: string) => lanes.get(letter.repeat(24));
    expect(of('a')).toEqual({ lane: 0, lanes: 2 });
    expect(of('b')).toEqual({ lane: 1, lanes: 2 });
    expect(of('c')).toEqual({ lane: 0, lanes: 2 });
    expect(of('d')).toEqual({ lane: 0, lanes: 1 });
  });

  it('are inside the hours that are shown', () => {
    expect(hoursOf([{ from: 570, to: 630 }])).toEqual([480, 1200]);
    expect(hoursOf([{ from: 410, to: 1530 }])).toEqual([360, 1560]);
  });
});

describe('the board with the keyboard', () => {
  const EVENT = `${API_URL}/orgs/${org().id}/events/${event.id}`;
  const hallB = { id: '7'.repeat(24), name: 'Hall B', capacity: null };
  let sessions: Session[];
  let sent: unknown[];
  beforeEach(() => {
    sent = [];
    sessions = [make('a', '09:00', '10:00'), make('b', '10:30', '11:30'), make('c', '09:00', '10:00', { roomId: hallB.id, status: 'draft' })]; // prettier-ignore
  });
  async function open(role: 'owner' | 'viewer' = 'owner', refuse = false) {
    server.use(
      http.get(`${API_URL}/orgs/${org().id}`, () => HttpResponse.json(org({ role }))),
      http.get(EVENT, () => HttpResponse.json(event)),
      http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [room, hallB] })),
      http.get(`${EVENT}/sessions`, () => {
        // In order of time, as the server gives them
        const data = sessions.toSorted((a, b) => a.startsAt.localeCompare(b.startsAt));
        return HttpResponse.json({ data, nextCursor: null });
      }),
      http.get(`${EVENT}/checklist`, () => HttpResponse.json({ items: [] })),
      http.patch(`${EVENT}/sessions/:id`, async ({ request, params }) => {
        const body = (await request.json()) as Partial<Session>;
        sent.push(body);
        if (refuse) return HttpResponse.json(problem(409, 'Maya is in another event at that time.'), { status: 409 }); // prettier-ignore
        sessions = sessions.map((one) =>
          one.id === params['id'] ? { ...one, ...body, version: one.version + 1 } : one,
        );
        return HttpResponse.json(sessions.find(({ id }) => id === params['id']));
      }),
    );
    renderPage(`/app/orgs/${org().id}/events/${event.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Board' }));
  }
  const block = (title: string) =>
    screen.getByRole('button', { name: new RegExp(`^${title} \\d`) });

  it('moves and stretches a session, says what is in the way, and saves only with Enter', async () => {
    await open();
    expect(block('c')).toHaveAccessibleName('c 09:00–10:00 Hall B, draft');
    block('a').focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(screen.getByText(/09:45–10:45, Hall A\. “b” is there at that time\./)).toBeVisible();
    await userEvent.keyboard('{ArrowRight}');
    expect(block('a')).toHaveFocus();
    expect(screen.getByText(/09:45–10:45, Hall B\. “c” is there at that time\./)).toBeVisible();
    await userEvent.keyboard('{ArrowDown}{Shift>}{ArrowDown}{/Shift}');
    expect(screen.getByText(/10:00–11:15, Hall B\. Nothing is in the way\./)).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent).toEqual([{ version: 1, startsAt: iso('10:00'), endsAt: iso('11:15'), roomId: hallB.id }])); // prettier-ignore
    await waitFor(() => expect(block('a')).toHaveFocus());

    // One click takes it back
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ version: 2, startsAt: iso('09:00'), endsAt: iso('10:00'), roomId: room.id }); // prettier-ignore
    await waitFor(() => expect(block('a')).toHaveAccessibleName('a 09:00–10:00 Hall A'));
  });

  it('leaves it where it was with Escape, and when the server refuses', async () => {
    await open('owner', true);
    block('a').focus();
    await userEvent.keyboard('{ArrowDown}{Escape}');
    expect(block('a')).toHaveAccessibleName('a 09:00–10:00 Hall A');
    await userEvent.keyboard('{Enter}');
    expect(sent).toEqual([]);
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(await screen.findByText('Maya is in another event at that time.')).toBeVisible();
    await waitFor(() => expect(block('a')).toHaveAccessibleName('a 09:00–10:00 Hall A'));
  });

  it('shows one day at a time, and nothing moves for somebody who only looks', async () => {
    sessions.push(session({ id: 'd'.repeat(24), title: 'd', startsAt: '2027-03-02T04:30:00.000Z', endsAt: '2027-03-02T05:30:00.000Z' })); // prettier-ignore
    await open('viewer');
    expect(screen.queryByRole('button', { name: /^d \d/ })).toBeNull();
    block('a').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(block('a')).toHaveAccessibleName('a 09:00–10:00 Hall A');
    expect(sent).toEqual([]);
    const days = within(screen.getByRole('group', { name: 'Day' }));
    await userEvent.click(days.getByRole('button', { name: 'Tuesday 2 March' }));
    expect(block('d')).toHaveAccessibleName('d 10:00–11:00 Hall A');
    expect(screen.queryByRole('button', { name: /^a \d/ })).toBeNull();
  });
});
