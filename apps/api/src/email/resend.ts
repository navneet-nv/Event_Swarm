import { z } from 'zod';
import type { Email, EmailSender, SendResult } from './email-sender.ts';

type Options = { apiKey: string; from: string; url?: string; timeoutMs?: number };

const DoneSchema = z.looseObject({ id: z.string() });
const ErrorSchema = z.looseObject({ name: z.string().optional() });

/** What a refusal means. Names and numbers are from resend.com/docs/api-reference/errors. */
function refusal(status: number, name: string): SendResult {
  if (status === 429) {
    const isQuota = name.includes('quota');
    return {
      kind: 'later',
      reason: isQuota ? 'The allowance of the email service is used up.' : 'The service is busy.',
    };
  }
  // Our key or our domain is the problem, and not this person
  if (status === 401 || status === 403) {
    return { kind: 'later', reason: 'The email service does not accept our account.' };
  }
  if (status === 409 || status >= 500) return { kind: 'later', reason: 'The service is busy.' };
  return { kind: 'refused', reason: 'The email service did not accept this address.' };
}

/**
 * Sends with Resend. It knows an email again by its key for 24 hours and does not send it twice. So
 * after a broken line we can simply ask again, and hardly ever have to say that we do not know.
 */
export function createResend({
  apiKey,
  from,
  url = 'https://api.resend.com',
  timeoutMs = 10_000,
}: Options): EmailSender {
  async function ask(email: Email): Promise<Response> {
    return fetch(`${url}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.key,
      },
      body: JSON.stringify({
        // The name of the organisation, and always our own address: another one fails the checks
        from: email.fromName ? `"${email.fromName.replace(/["\\\r\n]/g, '')}" <${from}>` : from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        ...(email.replyTo && { reply_to: email.replyTo }),
        ...(email.unsubscribeUrl && {
          headers: {
            'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        }),
        ...(email.tags && {
          tags: Object.entries(email.tags).map(([name, value]) => ({ name, value })),
        }),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  return {
    // The limit is ten, and another program may use the same account
    perSecond: 8,
    async send(email) {
      let failure: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let response: Response;
        try {
          response = await ask(email);
        } catch (error) {
          failure = error;
          continue;
        }
        const body: unknown = await response.json().catch(() => null);
        const done = DoneSchema.safeParse(body);
        if (response.ok && done.success) return { kind: 'sent', providerId: done.data.id };
        if (response.ok) throw new Error('Resend answered without an ID');
        const error = ErrorSchema.safeParse(body);
        return refusal(response.status, (error.success && error.data.name) || '');
      }
      throw new Error('Resend could not be reached', { cause: failure });
    },
  };
}
