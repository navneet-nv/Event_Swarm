import type { PayOrder } from '@elswarm/shared';

// razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps
const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';
type Options = {
  key: string;
  order_id: string;
  amount: number;
  currency: 'INR';
  name: string;
  description: string;
  prefill: { name: string; email?: string };
  /** In seconds. */
  timeout: number;
  handler: () => void;
  modal: { ondismiss: () => void };
};
declare global {
  interface Window {
    Razorpay?: new (options: Options) => { open(): void };
  }
}

let loading: Promise<void> | null = null;
/** Only when somebody wants to pay. Until then, the payment service does not know that they were here. */
function load(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(
        new Error('The payment form could not be loaded. Check your connection and try again.'),
      );
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * Opens the form of the payment service. True when it says that somebody has paid. That is no proof: our
 * server asks the service itself.
 */
export async function openCheckout(order: PayOrder): Promise<boolean> {
  await load();
  const { Razorpay } = window;
  if (!Razorpay) throw new Error('The payment form could not be loaded. Please try again.');
  return new Promise((resolve) => {
    new Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: 'INR',
      name: order.organization,
      description: order.description,
      prefill: { name: order.name, ...(order.email && { email: order.email }) },
      timeout: Math.max(60, Math.floor((Date.parse(order.until) - Date.now()) / 1000)),
      handler: () => resolve(true),
      modal: { ondismiss: () => resolve(false) },
    }).open();
  });
}
