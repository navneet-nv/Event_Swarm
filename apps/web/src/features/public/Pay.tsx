import { formatPaise, PayOrderSchema, TicketSchema, type Ticket } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatDay, formatTime } from '@/features/events/format';
import { useApiClient } from '@/lib/api-client-context';
import { openCheckout } from './checkout';

const LOOK_MS = 2000;

/** Pays for a place that is held. What the form says is only a reason to ask our server. */
export function Pay({ ticket }: { ticket: Ticket }) {
  const { code, pricePaise, heldUntil, event } = ticket;
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `/public/tickets/${code}`;
  const [isChecking, setChecking] = useState(false);
  useQuery({
    queryKey: ['public', 'ticket', code, 'check'],
    queryFn: async () => {
      const now = await api.request(`${path}/check`, { method: 'POST', schema: TicketSchema });
      // The page shows the ticket as soon as it is one
      cache.setQueryData(['public', 'ticket', code], now);
      return now.status;
    },
    enabled: isChecking,
    refetchInterval: LOOK_MS,
    gcTime: 0,
  });
  const pay = useMutation({
    mutationFn: async () => {
      const order = await api.request(`${path}/pay`, { method: 'POST', schema: PayOrderSchema });
      return openCheckout(order);
    },
    onSuccess: (hasPaid) => setChecking(hasPaid),
    onError: () => cache.invalidateQueries({ queryKey: ['public', 'ticket', code] }),
  });
  if (isChecking) {
    return (
      <div role="status" className="space-y-2">
        <p className="text-lg">Checking your payment…</p>
        <p className="text-muted-foreground">
          This can take a minute. You can also close this page: your ticket comes by email, and is
          at this address. Please do not pay again.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p>
        Your place is held
        {heldUntil &&
          ` until ${formatTime(heldUntil, event.timezone)} on ${formatDay(heldUntil, event.timezone)}`}
        . It is yours when you have paid.
      </p>
      {pay.error && (
        <p role="alert" className="text-destructive">
          {pay.error.message}
        </p>
      )}
      <Button size="lg" disabled={pay.isPending} onClick={() => pay.mutate()}>
        Pay {formatPaise(pricePaise)}
      </Button>
      <p className="text-sm text-muted-foreground">
        Razorpay takes the payment. We never see your card or your UPI ID.
      </p>
    </div>
  );
}
