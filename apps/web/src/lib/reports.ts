import { COLLECTS_NOTHING, scrubReport } from '@elswarm/shared';
import type * as SentryModule from '@sentry/react';

// Only its types. The code itself is loaded later, and only if it is wanted.
type Sentry = Pick<typeof SentryModule, 'init' | 'captureException'>;
let sentry: Promise<Sentry> | null = null;

/** Error reports to Sentry. It is loaded after the page, and only when there is an address. */
export function startReports(
  dsn: unknown,
  load: () => Promise<Sentry> = () => import('@sentry/react'),
): void {
  if (typeof dsn !== 'string' || dsn === '') return;
  sentry = load().then((loaded) => {
    loaded.init({ dsn, dataCollection: COLLECTS_NOTHING, beforeSend: scrubReport });
    return loaded;
  });
  // A blocker may keep it out. The page works the same without it.
  sentry.catch(() => undefined);
}

export function report(error: unknown): void {
  sentry?.then(({ captureException }) => captureException(error)).catch(() => undefined);
}
