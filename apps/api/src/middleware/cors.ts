import cors from 'cors';
import type { Env } from '../config/env.ts';

type Origins = Pick<Env, 'WEB_ORIGIN' | 'WEB_PREVIEW_ORIGIN_PATTERN'>;

/** Allows the web app's own origin and, when configured, its Vercel preview URLs. */
export function createOriginCheck(env: Origins): (origin: string | undefined) => boolean {
  const webOrigin = new URL(env.WEB_ORIGIN).origin;
  const preview = env.WEB_PREVIEW_ORIGIN_PATTERN
    ? new RegExp(env.WEB_PREVIEW_ORIGIN_PATTERN)
    : null;
  return (origin) => origin === webOrigin || (!!origin && !!preview?.test(origin));
}

export function createCors(env: Origins) {
  const isAllowed = createOriginCheck(env);
  return cors({
    origin: (origin, callback) => callback(null, isAllowed(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-Request-Id',
      'X-Visit',
      'X-Door',
      'X-Judge',
      'X-Sponsor',
    ],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  });
}
