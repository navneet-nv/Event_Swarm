import { z } from 'zod';
import type { Env } from '../../config/env.ts';
import { readLink, signLink } from '../../lib/signed-link.ts';

/** Emails are read for a long time. A link for leaving has to work for as long. */
const UNSUBSCRIBE_MS = 365 * 24 * 60 * 60 * 1000;
const ContentSchema = z.strictObject({ organizationId: z.string(), address: z.string() });

type LinkEnv = Pick<Env, 'WEB_ORIGIN' | 'API_ORIGIN' | 'RENDER_EXTERNAL_URL' | 'LINK_SECRET'>;
export type MailLinks = {
  /** The public page of an event. */
  event(slug: string | null): string;
  /** The ticket with this code. */
  ticket(code: string): string;
  /** One for people, which asks once more, and one for the button of mail programs. */
  unsubscribe(organizationId: string, address: string): { page: string; button: string };
};

const withoutSlash = (address: string) => address.replace(/\/$/, '');

export function createMailLinks(env: LinkEnv): MailLinks {
  const web = withoutSlash(env.WEB_ORIGIN);
  const api = withoutSlash(env.API_ORIGIN ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:4100');
  return {
    event: (slug) => (slug ? `${web}/e/${slug}` : web),
    ticket: (code) => `${web}/ticket/${code}`,
    unsubscribe(organizationId, address) {
      const until = Date.now() + UNSUBSCRIBE_MS;
      const token = signLink(env.LINK_SECRET, 'unsubscribe', { organizationId, address }, until);
      return { page: `${web}/unsubscribe/${token}`, button: `${api}/api/v1/unsubscribe/${token}` };
    },
  };
}

export const readUnsubscribe = (secret: string, token: string) =>
  readLink(secret, token, 'unsubscribe', ContentSchema);
