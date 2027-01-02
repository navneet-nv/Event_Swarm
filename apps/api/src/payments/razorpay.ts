import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { forbidden } from '../lib/errors.ts';
import { PaymentRefusal, type PaymentNews, type PaymentProvider } from './provider.ts';

type Options = {
  keyId: string;
  keySecret: string;
  webhookSecret?: string | undefined;
  url?: string;
  timeoutMs?: number;
};

// The fields are described in razorpay.com/docs/api and razorpay.com/docs/webhooks/payloads
const PaymentSchema = z.looseObject({
  id: z.string(),
  order_id: z.string().nullable(),
  amount: z.number().int(),
  currency: z.string(),
  status: z.string(),
});
const RefundSchema = z.looseObject({
  id: z.string(),
  status: z.enum(['pending', 'processed', 'failed']),
});
const OrderSchema = z.looseObject({ id: z.string(), amount: z.number().int() });
const ProblemSchema = z.looseObject({
  error: z.looseObject({ code: z.string().optional(), description: z.string().optional() }),
});
const NewsSchema = z.looseObject({
  event: z.string(),
  payload: z.looseObject({
    payment: z.looseObject({ entity: PaymentSchema }).optional(),
    refund: z.looseObject({ entity: RefundSchema }).optional(),
  }),
});

const toPayment = ({ id, order_id, amount, currency, status }: z.output<typeof PaymentSchema>) => ({
  id,
  orderId: order_id ?? '',
  amountPaise: amount,
  currency,
  // A payment that was given back was captured before
  isCaptured: status === 'captured' || status === 'refunded',
});

/** Is this really from them? The signature is over the body as it came. */
export function isSigned(secret: string, body: string, signature: string | undefined): boolean {
  const given = Buffer.from(signature ?? '', 'hex');
  const right = createHmac('sha256', secret).update(body).digest();
  return given.length === right.length && timingSafeEqual(given, right);
}

export function createRazorpay(options: Options): PaymentProvider {
  const { keyId, keySecret, webhookSecret, url = 'https://api.razorpay.com' } = options;
  const { timeoutMs = 10_000 } = options;

  async function call<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<z.output<Schema>> {
    const response = await fetch(`${url}/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const answer: unknown = await response.json().catch(() => null);
    if (response.ok) return schema.parse(answer);
    const problem = ProblemSchema.safeParse(answer);
    const text = (problem.success && problem.data.error.description) || 'no reason given';
    // 401: our key. 409: the same is being done at this moment. Both may work later.
    if (response.status === 400) throw new PaymentRefusal(text);
    throw new Error(`Razorpay answered ${response.status}: ${text}`);
  }

  return {
    name: 'razorpay',
    keyId,
    async createOrder({ amountPaise, receipt }) {
      const order = await call('/orders', OrderSchema, {
        amount: amountPaise,
        currency: 'INR',
        receipt,
      });
      if (order.amount !== amountPaise) throw new Error('Razorpay made an order of another amount');
      return order.id;
    },
    async listPayments(orderId) {
      const schema = z.looseObject({ items: z.array(PaymentSchema) });
      return (await call(`/orders/${orderId}/payments`, schema)).items.map(toPayment);
    },
    async refund({ paymentId, amountPaise, key }) {
      const refund = await call(
        `/payments/${paymentId}/refund`,
        RefundSchema,
        { amount: amountPaise, speed: 'normal', receipt: key },
        { 'X-Refund-Idempotency': key },
      );
      return { refundId: refund.id, status: refund.status };
    },
    readNews(body, signature): PaymentNews | null {
      if (!webhookSecret || !isSigned(webhookSecret, body, signature)) {
        throw forbidden('The signature is not right.');
      }
      const news = NewsSchema.safeParse(JSON.parse(body));
      if (!news.success) return null;
      const { event, payload } = news.data;
      if (event.startsWith('refund.') && payload.refund) {
        const { id, status } = payload.refund.entity;
        return { type: 'refund', refundId: id, status };
      }
      if ((event === 'payment.captured' || event === 'order.paid') && payload.payment) {
        return { type: 'payment', payment: toPayment(payload.payment.entity) };
      }
      return null;
    },
  };
}
