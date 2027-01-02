/** One attempt to pay an order, as the service knows it. */
export type ProviderPayment = {
  id: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  /** True when the money is really ours. Only then something was paid. */
  isCaptured: boolean;
};
export type RefundStatus = 'pending' | 'processed' | 'failed';

/** News from the service, after its signature was checked. Anything else is null. */
export type PaymentNews =
  | { type: 'payment'; payment: ProviderPayment }
  | { type: 'refund'; refundId: string; status: RefundStatus };

/** The service did not accept something. Trying the same again makes no sense. */
export class PaymentRefusal extends Error {
  override name = 'PaymentRefusal';
}

/** A service that takes money for us. Each one is a file in this folder. */
export type PaymentProvider = {
  name: 'razorpay';
  /** Public: the payment form in the browser needs it. */
  keyId: string;
  createOrder(order: { amountPaise: number; receipt: string }): Promise<string>;
  /** The truth about an order, whatever a browser says. */
  listPayments(orderId: string): Promise<ProviderPayment[]>;
  /** The same key gives the same refund, so asking again after a broken line is safe. */
  refund(refund: {
    paymentId: string;
    amountPaise: number;
    key: string;
  }): Promise<{ refundId: string; status: RefundStatus }>;
  /** null for news that we do not need. Throws when the signature is wrong. */
  readNews(body: string, signature: string | undefined): PaymentNews | null;
};
