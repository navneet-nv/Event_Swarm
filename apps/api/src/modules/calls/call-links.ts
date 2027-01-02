import { z } from 'zod';
import type { Env } from '../../config/env.ts';
import { readLink, signLink } from '../../lib/signed-link.ts';
import type { CallScope } from './call.repo.ts';

/** Longer than a call can wait in the queue of the service, ring and last. */
const CALL_LINK_MS = 2 * 60 * 60 * 1000;
const ContentSchema = z.strictObject({ organizationId: z.string(), callId: z.string() });

export type LinkEnv = Pick<Env, 'API_ORIGIN' | 'RENDER_EXTERNAL_URL' | 'LINK_SECRET'>;
/** Two addresses for the phone service. Each is the permission for one call. */
export type CallLinks = (call: CallScope) => { lineUrl: string; statusUrl: string };

export function createCallLinks(env: LinkEnv): CallLinks {
  const api = apiOf(env);
  return ({ organizationId, callId }) => {
    const until = Date.now() + CALL_LINK_MS;
    const token = signLink(env.LINK_SECRET, 'call', { organizationId, callId }, until);
    return {
      lineUrl: `${api.replace(/^http/, 'ws')}/line/${token}`,
      statusUrl: `${api}/status/${token}`,
    };
  };
}

/** One year. An organiser puts this address into the settings of their phone number once. */
const INCOMING_MS = 365 * 24 * 60 * 60 * 1000;
/** Between "somebody calls" and "the line is open" are seconds. */
const CALLER_MS = 2 * 60 * 1000;
const LineSchema = z.strictObject({ organizationId: z.string(), eventId: z.string() });
const CallerSchema = LineSchema.extend({ visitId: z.string() });
export type HelplineScope = z.output<typeof LineSchema>;
export type Caller = z.output<typeof CallerSchema>;

const apiOf = (env: LinkEnv) =>
  `${(env.API_ORIGIN ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:4100').replace(/\/$/, '')}/api/v1/phone`;
/** Where a phone service asks what to do with a call for the helpline of an event. */
export const incomingAddress = (env: LinkEnv, scope: HelplineScope) =>
  `${apiOf(env)}/incoming/${signLink(env.LINK_SECRET, 'incoming', scope, Date.now() + INCOMING_MS)}`;
export const callerLine = (env: LinkEnv, caller: Caller) =>
  `${apiOf(env).replace(/^http/, 'ws')}/line/${signLink(env.LINK_SECRET, 'caller', caller, Date.now() + CALLER_MS)}`;
export const readIncoming = (secret: string, token: string) =>
  readLink(secret, token, 'incoming', LineSchema);
export const readCaller = (secret: string, token: string) =>
  readLink(secret, token, 'caller', CallerSchema);

export const readCallLink = (secret: string, token: string): CallScope | null =>
  readLink(secret, token, 'call', ContentSchema);
