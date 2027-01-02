import type { JobData } from '../../jobs/jobs.ts';
import { unavailable } from '../../lib/errors.ts';
import { PaymentRefusal, type PaymentProvider } from '../../payments/provider.ts';
import { requireNotStopped } from '../stop-switch/stop-switch.service.ts';
import * as payments from './payment.repo.ts';

/**
 * Sends money back. Our ID is the key at the service, so the same refund can be asked for again after a
 * crash or a broken line, and the money goes back once.
 */
export function createRefundJob(provider: PaymentProvider | null) {
  return async ({ organizationId, refundId }: JobData<'payment.refund'>): Promise<void> => {
    const refund = await payments.findRefund(organizationId, refundId);
    if (refund?.status !== 'waiting') return;
    if (!provider) throw unavailable('No payment service is connected, so no money was sent back.');
    await requireNotStopped(organizationId);
    try {
      const { paymentId, amountPaise } = refund;
      const sent = await provider.refund({ paymentId, amountPaise, key: refundId });
      await payments.setOwner(sent.refundId, organizationId);
      await payments.updateRefund(refund, { refundId: sent.refundId, status: sent.status });
    } catch (error) {
      if (!(error instanceof PaymentRefusal)) throw error;
      const problem = `The payment service refused: ${error.message}`.slice(0, 300);
      await payments.updateRefund(refund, { status: 'failed', problem });
    }
  };
}
