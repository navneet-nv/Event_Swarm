import type { Env } from '../config/env.ts';
import type { PaymentProvider } from './provider.ts';
import { createRazorpay } from './razorpay.ts';

type PaymentEnv = Pick<Env, 'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET' | 'RAZORPAY_WEBHOOK_SECRET'>;

/** null = no payment service is connected. Then only free tickets can be given out. */
export function createPayments(env: PaymentEnv): PaymentProvider | null {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret } = env;
  if (!keyId || !keySecret) return null;
  return createRazorpay({ keyId, keySecret, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET });
}
