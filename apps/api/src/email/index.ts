import type { Env } from '../config/env.ts';
import type { EmailSender } from './email-sender.ts';

/** null = no email service is connected. Then nothing is sent, and the app says so (S4-T07). */
export function createEmailSender(_env: Env): EmailSender | null {
  return null;
}
