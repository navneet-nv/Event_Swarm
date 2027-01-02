import { z } from 'zod';
import type { Env } from '../../config/env.ts';
import { readLink, signLink } from '../../lib/signed-link.ts';
import type { CallScope } from './call.repo.ts';

/** Longer than a call can wait in the queue of the service, ring and last. */
const CALL_LINK_MS = 2 * 60 * 60 * 1000;
const ContentSchema = z.strictObject({ organizationId: z.string(), callId: z.string() });

type LinkEnv = Pick<Env, 'API_ORIGIN' | 'RENDER_EXTERNAL_URL' | 'LINK_SECRET'>;
/** Two addresses for the phone service. Each is the permission for one call. */
export type CallLinks = (call: CallScope) => { lineUrl: string; statusUrl: string };

export function createCallLinks(env: LinkEnv): CallLinks {
  const origin = env.API_ORIGIN ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:4100';
  const api = `${origin.replace(/\/$/, '')}/api/v1/phone`;
  return ({ organizationId, callId }) => {
    const until = Date.now() + CALL_LINK_MS;
    const token = signLink(env.LINK_SECRET, 'call', { organizationId, callId }, until);
    return {
      lineUrl: `${api.replace(/^http/, 'ws')}/line/${token}`,
      statusUrl: `${api}/status/${token}`,
    };
  };
}

export const readCallLink = (secret: string, token: string): CallScope | null =>
  readLink(secret, token, 'call', ContentSchema);
