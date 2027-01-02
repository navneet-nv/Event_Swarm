import type { Env } from '../config/env.ts';
import type { EmailSender } from './email-sender.ts';
import { createResend } from './resend.ts';

/** null = no email service is connected. Then messages can be prepared, but not approved. */
export function createEmailSender({
  RESEND_API_KEY,
  EMAIL_FROM,
}: Pick<Env, 'RESEND_API_KEY' | 'EMAIL_FROM'>): EmailSender | null {
  if (!RESEND_API_KEY || !EMAIL_FROM) return null;
  return createResend({ apiKey: RESEND_API_KEY, from: EMAIL_FROM });
}
