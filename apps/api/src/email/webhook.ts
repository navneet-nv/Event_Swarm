import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Older or newer than this is a repeat of an old message, or a wrong clock. */
const TOLERANCE_S = 5 * 60;

type Headers = {
  id?: string | undefined;
  timestamp?: string | undefined;
  signature?: string | undefined;
};

/**
 * Is this really from the email service? The signature is over the body as it came, so the body must not
 * be parsed before. See docs.svix.com/receiving/verifying-payloads/how-manual.
 */
export function isSigned(
  secret: string,
  body: string,
  { id, timestamp, signature }: Headers,
  now = Date.now(),
): boolean {
  if (!id || !timestamp || !signature) return false;
  const age = Math.abs(now / 1000 - Number(timestamp));
  if (!(age <= TOLERANCE_S)) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const right = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(' ').some((entry) => {
    const [version, text = ''] = entry.split(',');
    const given = Buffer.from(text, 'base64');
    return version === 'v1' && given.length === right.length && timingSafeEqual(given, right);
  });
}

/** What we need of an event. The tags are our own, and say whose email it was. */
export const EmailEventSchema = z.looseObject({
  type: z.string(),
  data: z.looseObject({
    tags: z
      .looseObject({
        org: z.string().regex(/^[0-9a-f]{24}$/),
        delivery: z.string().regex(/^[0-9a-f]{24}$/),
      })
      .optional(),
    bounce: z.looseObject({ type: z.string() }).optional(),
  }),
});
export type EmailEvent = z.infer<typeof EmailEventSchema>;
