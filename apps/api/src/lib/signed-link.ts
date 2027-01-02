import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

type Act =
  'upload' | 'download' | 'voice' | 'visit' | 'unsubscribe' | 'call' | 'incoming' | 'caller';
const LinkSchema = z.strictObject({ act: z.string(), until: z.number(), content: z.unknown() });

const sign = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest();

/** Everything that the link allows is inside it, so that nobody can change it or make one. */
export function signLink(secret: string, act: Act, content: object, until: number): string {
  const text = Buffer.from(JSON.stringify({ act, until, content })).toString('base64url');
  return `${text}.${sign(secret, text).toString('base64url')}`;
}

/** null for a link that is wrong, too old, or for something else. */
export function readLink<Content extends z.ZodType>(
  secret: string,
  token: string,
  act: Act,
  content: Content,
): z.output<Content> | null {
  const [text = '', signature = ''] = token.split('.');
  const given = Buffer.from(signature, 'base64url');
  const right = sign(secret, text);
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const link = LinkSchema.parse(JSON.parse(Buffer.from(text, 'base64url').toString()));
  return link.act === act && link.until > Date.now() ? content.parse(link.content) : null;
}
