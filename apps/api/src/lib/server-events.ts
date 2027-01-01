import type { Response } from 'express';

/** Networks close a line on which nothing happens. */
const SIGNAL_MS = 15_000;
const RECHECK_MS = 60_000;

type Options = {
  check: (event: object) => unknown;
  isStillAllowed: () => Promise<boolean>;
  signal: AbortSignal;
};

/** Writes events until there are no more, the reader leaves, or the reader may not read any more. */
export async function sendEvents(
  res: Response,
  events: AsyncIterator<object>,
  first: IteratorResult<object>,
  { check, isStillAllowed, signal }: Options,
): Promise<void> {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    // Some proxies collect an answer before they pass it on
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const signals = setInterval(() => res.write(': still here\n\n'), SIGNAL_MS);
  const doors = setInterval(() => {
    void isStillAllowed().then((isAllowed) => {
      if (!isAllowed) res.end();
    });
  }, RECHECK_MS);
  try {
    for (let next = first; !next.done && !res.writableEnded; next = await events.next()) {
      const event = check(next.value) as { n?: number };
      const id = event.n === undefined ? '' : `id: ${event.n}\n`;
      res.write(`${id}data: ${JSON.stringify(event)}\n\n`);
    }
  } catch (error) {
    // Whoever left does not need an answer, and for anybody else the headers are gone already
    if (!signal.aborted) throw error;
  } finally {
    clearInterval(signals);
    clearInterval(doors);
    await events.return?.();
    res.end();
  }
}
