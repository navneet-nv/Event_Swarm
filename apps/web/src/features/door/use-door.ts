import {
  DoorStateSchema,
  MAX_SCANS,
  ScannedListSchema,
  type Guest,
  type Scan,
  type ScanResult,
} from '@elswarm/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';
import {
  checkIn,
  codeIn,
  forget,
  hashOf,
  merge,
  readSaved,
  save,
  settle,
  type Saved,
} from './door';

const SYNC_MS = 5000;
/** At the door nobody waits longer than this for an answer. */
const ASK_MS = 4000;

/** `offline`: nobody in the list has this code, and there is no internet to ask. */
export type Outcome = { result: ScanResult | 'offline'; guest: Guest | null };

/** One phone at the door. It decides by itself, and tells the server whenever it can. */
export function useDoor(key: string) {
  const api = useApiClient();
  const [saved, setSaved] = useState<Saved | null>(() => {
    const before = readSaved();
    // Another key is another door, perhaps of another event
    return before?.key === key ? before : null;
  });
  const [isOnline, setOnline] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [doubles, setDoubles] = useState<Guest[]>([]);
  /** Talks to the server at once, so that others see who has come. */
  const hurry = useRef(() => {});
  /** What is right at this moment. Scans and answers can come between two pictures on the screen. */
  const now = useRef(saved);
  const update = useCallback((next: Saved) => {
    now.current = next;
    save(next);
    setSaved(next);
  }, []);

  const send = useCallback(
    (scans: Scan[], timeoutMs?: number) =>
      api.request('/public/door/scans', {
        method: 'POST',
        body: { scans },
        schema: ScannedListSchema,
        ...(timeoutMs && { timeoutMs }),
      }),
    [api],
  );
  const sync = useCallback(async () => {
    try {
      while (now.current && now.current.queue.length > 0) {
        const { results } = await send(now.current.queue.slice(0, MAX_SCANS));
        const { saved: next, doubles: found } = settle(now.current, results);
        update(next);
        if (found.length > 0) setDoubles((all) => [...all, ...found]);
      }
      const since = now.current?.at;
      const state = await api.request(
        `/public/door${since ? `?since=${encodeURIComponent(since)}` : ''}`,
        { schema: DoorStateSchema },
      );
      update(merge(now.current, key, state));
      setOnline(true);
      setProblem(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // The key was taken back, so nothing of the list may stay on this phone
        forget();
        now.current = null;
        setSaved(null);
        setProblem(error.message);
        return;
      }
      setOnline(false);
      if (!now.current) setProblem('There is no internet, and this phone has no list yet.');
    }
  }, [api, key, send, update]);

  useEffect(() => {
    let isOver = false;
    let isRunning = false;
    let isWanted = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (isOver) return;
      if (isRunning) {
        isWanted = true;
        return;
      }
      clearTimeout(timer);
      isRunning = true;
      isWanted = false;
      await sync();
      isRunning = false;
      if (!isOver) timer = setTimeout(() => void loop(), isWanted ? 0 : SYNC_MS);
    };
    const start = () => void loop();
    hurry.current = start;
    start();
    // Not only when the next round would be due
    window.addEventListener('online', start);
    return () => {
      isOver = true;
      clearTimeout(timer);
      window.removeEventListener('online', start);
    };
  }, [sync]);

  const letIn = (guest: Guest): Outcome => {
    if (!now.current) return { result: 'unknown', guest: null };
    const { saved: next, ...judged } = checkIn(now.current, guest);
    update(next);
    hurry.current();
    return judged;
  };

  /** Judges what a camera has read. */
  const check = async (text: string): Promise<Outcome> => {
    const code = codeIn(text);
    if (!code) return { result: 'unknown', guest: null };
    const hash = await hashOf(code);
    const guest = now.current?.guests.find((one) => one.hash === hash);
    if (guest) return letIn(guest);
    // Somebody who got the ticket a minute ago is not in the list yet
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    try {
      const { results } = await send([{ id, guestId: null, code, at, wasLetIn: true }], ASK_MS);
      const [answer] = results;
      if (!answer || !now.current) return { result: 'unknown', guest: null };
      update(settle(now.current, results).saved);
      return { result: answer.result, guest: answer.guest };
    } catch {
      return { result: 'offline', guest: null };
    }
  };

  return {
    saved,
    isOnline,
    problem,
    doubles,
    letIn,
    check,
    clearDoubles: () => setDoubles([]),
  };
}
