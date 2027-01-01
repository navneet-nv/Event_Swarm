import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const LinkSchema = z.strictObject({
  act: z.enum(['upload', 'download']),
  organizationId: z.string(),
  fileId: z.string(),
  until: z.number(),
});
type Link = z.infer<typeof LinkSchema>;

const sign = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest();

/** Everything that the link allows is inside it, so that nobody can change it or make one. */
export function signLink(secret: string, link: Link): string {
  const text = Buffer.from(JSON.stringify(link)).toString('base64url');
  return `${text}.${sign(secret, text).toString('base64url')}`;
}

/** null for a link that is wrong, too old, or for something else. */
export function readLink(secret: string, token: string, act: Link['act']): Link | null {
  const [text = '', signature = ''] = token.split('.');
  const given = Buffer.from(signature, 'base64url');
  const right = sign(secret, text);
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const link = LinkSchema.parse(JSON.parse(Buffer.from(text, 'base64url').toString()));
  return link.act === act && link.until > Date.now() ? link : null;
}
