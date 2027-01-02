import {
  DoorStateSchema,
  GuestSchema,
  ScanSchema,
  type DoorState,
  type Guest,
  type Scan,
  type Scanned,
  type ScanResult,
} from '@elswarm/shared';
import { z } from 'zod';

const KEY = 'door';

const SavedSchema = z.strictObject({
  key: z.string(),
  door: z.string(),
  event: DoorStateSchema.shape.event,
  expiresAt: z.iso.datetime(),
  at: z.iso.datetime(),
  guests: z.array(GuestSchema),
  /** Scans that the server does not know yet, in their order. */
  queue: z.array(ScanSchema),
});
/** Everything that this phone knows. It is enough to go on without internet. */
export type Saved = z.infer<typeof SavedSchema>;

/** What was kept on this phone. Nothing is left of it when its key is not good any more. */
export function readSaved(now = Date.now()): Saved | null {
  try {
    const saved = SavedSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? ''));
    if (Date.parse(saved.expiresAt) > now) return saved;
  } catch {
    // Nothing there, or from an older version of this page
  }
  forget();
  return null;
}
export const save = (saved: Saved) => localStorage.setItem(KEY, JSON.stringify(saved));
export const forget = () => localStorage.removeItem(KEY);

/** A ticket is scanned as the address of its page. null for any other code. */
export const codeIn = (text: string): string | null =>
  /(?:^|\/ticket\/)([\w-]{22})$/.exec(text.trim())?.[1] ?? null;

export async function hashOf(code: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What the phone can say by itself. */
export function judge({ status, checkedInAt }: Guest): ScanResult {
  if (status === 'unconfirmed' || status === 'unpaid') return status;
  if (status !== 'confirmed') return 'not_valid';
  return checkedInAt ? 'again' : 'ok';
}

const replace = (guests: Guest[], changed: readonly Guest[]): Guest[] => {
  const byId = new Map(guests.map((guest) => [guest.id, guest]));
  for (const guest of changed) byId.set(guest.id, guest);
  return [...byId.values()];
};
/** Who was let in here and is still unknown to the server must not count as new again. */
function withQueue(guests: Guest[], queue: Scan[]): Guest[] {
  const letIn = new Map(
    queue.flatMap(({ guestId, at, wasLetIn }) => (guestId && wasLetIn ? [[guestId, at]] : [])),
  );
  return guests.map((guest) => {
    const at = letIn.get(guest.id);
    return at && !guest.checkedInAt ? { ...guest, checkedInAt: at } : guest;
  });
}

/** The news of the server together with what happened here in the meantime. */
export function merge(before: Saved | null, key: string, state: DoorState): Saved {
  const { guests, ...rest } = state;
  const queue = before?.queue ?? [];
  const all = replace(before?.guests ?? [], guests);
  return { ...rest, key, queue, guests: withQueue(all, queue) };
}

export type Judged = { result: ScanResult; guest: Guest };
/** Judges somebody from the list, and remembers it for the server. */
export function checkIn(saved: Saved, guest: Guest, now = new Date()): { saved: Saved } & Judged {
  const result = judge(guest);
  const at = now.toISOString();
  const wasLetIn = result === 'ok';
  const scan: Scan = { id: crypto.randomUUID(), guestId: guest.id, code: null, at, wasLetIn };
  const after = wasLetIn ? { ...guest, checkedInAt: at } : guest;
  return {
    result,
    // As it was before, so that "again" can say when the first time was
    guest: wasLetIn ? after : guest,
    saved: { ...saved, guests: replace(saved.guests, [after]), queue: [...saved.queue, scan] },
  };
}

/** Takes what the server has answered out of the queue, and finds out who came in twice. */
export function settle(saved: Saved, results: Scanned[]): { saved: Saved; doubles: Guest[] } {
  const byId = new Map(results.map((one) => [one.id, one]));
  const doubles = saved.queue.flatMap(({ id, wasLetIn }) => {
    const answer = byId.get(id);
    return wasLetIn && answer?.guest && answer.result !== 'ok' ? [answer.guest] : [];
  });
  const queue = saved.queue.filter(({ id }) => !byId.has(id));
  const guests = replace(
    saved.guests,
    results.flatMap(({ guest }) => guest ?? []),
  );
  return { doubles, saved: { ...saved, queue, guests: withQueue(guests, queue) } };
}

/** For somebody without a phone. */
export function search(guests: Guest[], typed: string): Guest[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.join('').length < 2) return [];
  return guests
    .filter(({ name, status }) => {
      const low = name.toLowerCase();
      return status === 'confirmed' && words.every((word) => low.includes(word));
    })
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .slice(0, 8);
}
