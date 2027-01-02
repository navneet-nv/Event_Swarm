import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRazorpay } from '../../src/payments/razorpay.ts';

export const KEYS = { keyId: 'rzp_test_1', keySecret: 'secret', webhookSecret: 'webhook secret' };

type Order = { id: string; amount: number; receipt: string };
type Payment = { id: string; order_id: string; amount: number; currency: string; status: string };
type Refund = { id: string; payment_id: string; amount: number; status: string; key: string };

/** Plays the part of Razorpay, as far as their documentation describes it. No money moves. */
export async function startStandInPayments() {
  const orders: Order[] = [];
  const payments: Payment[] = [];
  const refunds: Refund[] = [];
  let isDown = false;
  /** What the next refund gets as an answer instead. */
  let refusal: string | null = null;

  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (part: Buffer) => (text += part.toString()));
    req.on('end', () => {
      const reply = (status: number, body: object) => res.writeHead(status).end(JSON.stringify(body));
      const refuse = (description: string) =>
        reply(400, { error: { code: 'BAD_REQUEST_ERROR', description } });
      if (isDown) return void req.socket.destroy();
      const login = `Basic ${Buffer.from(`${KEYS.keyId}:${KEYS.keySecret}`).toString('base64')}`;
      if (req.headers.authorization !== login) return void reply(401, {});
      const body = (text ? JSON.parse(text) : {}) as {
        amount: number;
        currency: string;
        receipt: string;
      };
      const [, orderId] = /^\/v1\/orders\/(\w+)\/payments$/.exec(req.url ?? '') ?? [];
      const [, paymentId] = /^\/v1\/payments\/(\w+)\/refund$/.exec(req.url ?? '') ?? [];
      if (req.url === '/v1/orders') {
        const { amount, currency, receipt } = body;
        if (!Number.isInteger(amount) || amount < 100) return void refuse('The amount must be at least INR 1.00.');
        if (currency !== 'INR' || receipt.length > 40) return void refuse('Wrong currency or receipt');
        if (orders.some((one) => one.receipt === receipt)) return void refuse('Duplicate request');
        const order = { id: `order_${orders.length + 1}${Date.now()}`, amount, receipt };
        orders.push(order);
        return void reply(200, { ...order, entity: 'order', currency, status: 'created' });
      }
      if (orderId) {
        const items = payments.filter((one) => one.order_id === orderId);
        return void reply(200, { entity: 'collection', count: items.length, items });
      }
      if (paymentId) {
        const key = String(req.headers['x-refund-idempotency'] ?? '');
        if (!/^[\w-]{10,}$/.test(key)) return void refuse('The idempotency key is not valid');
        const known = refunds.find((one) => one.key === key);
        if (known) return void reply(200, known);
        if (refusal) return void refuse(refusal);
        const { amount } = body;
        const payment = payments.find(({ id }) => id === paymentId);
        const before = refunds.filter((one) => one.payment_id === paymentId);
        const left = (payment?.amount ?? 0) - before.reduce((sum, one) => sum + one.amount, 0);
        if (amount > left) return void refuse('The refund amount provided is greater than amount captured.');
        const refund = { id: `rfnd_${refunds.length + 1}${Date.now()}`, payment_id: paymentId, amount, status: 'pending', key };
        refunds.push(refund);
        return void reply(200, { ...refund, entity: 'refund' });
      }
      reply(404, {});
    });
  }); // prettier-ignore
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sign = (text: string) =>
    createHmac('sha256', KEYS.webhookSecret).update(text).digest('hex');

  return {
    provider: createRazorpay({ ...KEYS, url, timeoutMs: 1000 }),
    orders,
    payments,
    refunds,
    /** Somebody pays an order in the form of the service. */
    pay(
      orderId: string,
      { status = 'captured', amount }: { status?: string; amount?: number } = {},
    ) {
      const payment: Payment = {
        id: `pay_${payments.length + 1}${Date.now()}`,
        order_id: orderId,
        amount: amount ?? orders.find(({ id }) => id === orderId)?.amount ?? 0,
        currency: 'INR',
        status,
      };
      payments.push(payment);
      return payment;
    },
    /** What the service posts to us about something. */
    news(event: string, payload: { payment?: Payment; refund?: object }) {
      const wrapped = Object.fromEntries(
        Object.entries(payload).map(([name, entity]) => [name, { entity }]),
      );
      const body = JSON.stringify({ entity: 'event', event, payload: wrapped });
      return { body, signature: sign(body) };
    },
    setDown: (value: boolean) => (isDown = value),
    refuseWith: (text: string | null) => (refusal = text),
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
