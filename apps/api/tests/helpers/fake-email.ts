import { setTimeout as sleep } from 'node:timers/promises';
import type { Redis } from 'ioredis';
import type { Email, EmailSender, SendResult } from '../../src/email/email-sender.ts';

/** An email service that only writes down in Redis who got something, also when its sender dies. */
export function fakeEmail(
  redis: Redis,
  key: string,
  options: {
    perSecond?: number;
    takesMs?: number;
    answer?: (email: Email) => SendResult | Error | undefined;
  } = {},
): EmailSender {
  const { perSecond = 2000, takesMs = 0, answer } = options;
  return {
    perSecond,
    async send(email) {
      const other = answer?.(email);
      if (other instanceof Error) throw other;
      if (other) return other;
      // It has the email now. What comes after this line may never reach us.
      const id = await redis.rpush(key, email.to);
      if (takesMs > 0) await sleep(takesMs);
      return { kind: 'sent', providerId: `fake-${id}` };
    },
  };
}
