import type { Env } from '../config/env.ts';
import type { PhoneService } from './phone.ts';
import { createTwilio } from './twilio.ts';

type PhoneEnv = Pick<Env, 'TWILIO_ACCOUNT_SID' | 'TWILIO_AUTH_TOKEN' | 'PHONE_FROM'>;

/** null = no phone service is connected. Then calls can be prepared and practised, but not approved. */
export function createPhone(env: PhoneEnv): PhoneService | null {
  const { TWILIO_ACCOUNT_SID: accountSid, TWILIO_AUTH_TOKEN: authToken, PHONE_FROM: from } = env;
  return accountSid && authToken && from ? createTwilio({ accountSid, authToken, from }) : null;
}
