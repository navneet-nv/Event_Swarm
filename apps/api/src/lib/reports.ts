import { COLLECTS_NOTHING, scrubReport } from '@elswarm/shared';
import * as Sentry from '@sentry/node';
import type { Env } from '../config/env.ts';

const CLOSE_MS = 2000;

export type Reports = {
  report: (error: unknown) => void;
  /** Sends what is still waiting, before the process ends. */
  close(): Promise<void>;
};

/** Error reports to Sentry. Without an address nothing is sent, and the log has everything anyway. */
export function createReports({
  SENTRY_DSN,
  APP_ENV,
}: Pick<Env, 'SENTRY_DSN' | 'APP_ENV'>): Reports {
  if (!SENTRY_DSN) return { report: () => undefined, close: () => Promise.resolve() };
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: APP_ENV,
    dataCollection: COLLECTS_NOTHING,
    beforeSend: scrubReport,
  });
  return {
    report: (error) => void Sentry.captureException(error),
    close: async () => void (await Sentry.close(CLOSE_MS)),
  };
}
