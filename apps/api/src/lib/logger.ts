import { scrub } from '@elswarm/shared';
import { pino, type DestinationStream, type LogFn, type Logger } from 'pino';
import type { Env } from '../config/env.ts';
import { currentTrace } from './trace.ts';

export type { Logger };

const REDACTED_PATHS = [
  'authorization',
  'cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

const ERROR = pino.levels.values['error'] ?? 50;

type SafeError = { type: string; message: string; stack?: string; code?: unknown; cause?: unknown };

/**
 * An error for the log. Errors quote what caused them: the database repeats the address that exists
 * already, and a provider repeats our request. So only these fields, and nothing personal in them.
 */
function safeError(error: unknown): SafeError {
  if (!(error instanceof Error)) return { type: typeof error, message: scrub(String(error)) };
  const { code } = error as { code?: unknown };
  return {
    type: error.name,
    message: scrub(error.message),
    ...(error.stack && { stack: scrub(error.stack) }),
    ...((typeof code === 'string' || typeof code === 'number') && { code }),
    ...(error.cause !== undefined && { cause: safeError(error.cause) }),
  };
}

export function createLogger(
  env: Pick<Env, 'NODE_ENV' | 'LOG_LEVEL'>,
  destination?: DestinationStream,
  /** Hears of every error that is logged, for a service that wakes somebody up. */
  report?: (error: unknown) => void,
): Logger {
  const options = {
    level: env.LOG_LEVEL,
    mixin: () => ({ ...currentTrace() }),
    serializers: { err: safeError },
    hooks: {
      logMethod(this: Logger, args: Parameters<LogFn>, method: LogFn, level: number) {
        const [first] = args as unknown[];
        if (report && level >= ERROR && typeof first === 'object' && first && 'err' in first) {
          report(first.err);
        }
        method.apply(this, args);
      },
    },
    redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
  };
  if (destination) return pino(options, destination);
  if (env.NODE_ENV !== 'development') return pino(options);
  return pino({
    ...options,
    transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname' } },
  });
}
