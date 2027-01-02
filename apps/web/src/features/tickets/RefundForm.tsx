import { formatPaise, parseRupees, type Registration, type Role } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { Check } from '@/components/Check';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { usePrepareMessage } from '@/features/messages/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';

type Props = {
  orgId: string;
  eventId: string;
  role: Role;
  registration: Registration;
  onClose: () => void;
};

/** Prepares a refund. Somebody who may decide about money approves it, perhaps the same person. */
export function RefundForm({ orgId, eventId, role, registration, onClose }: Props) {
  const { id, name, paidPaise, refundedPaise, status } = registration;
  const left = paidPaise - refundedPaise;
  const prepare = usePrepareMessage(orgId);
  const [amount, setAmount] = useState(String(left / 100));
  const [reason, setReason] = useState('');
  const isConfirmed = status === 'confirmed';
  const [cancelTicket, setCancelTicket] = useState(isConfirmed);
  const amountPaise = parseRupees(amount);
  const isRight = amountPaise !== null && amountPaise >= 100 && amountPaise <= left;
  if (prepare.data) {
    return (
      <div className="space-y-3">
        <ProposalCard orgId={orgId} role={role} proposalId={prepare.data.id} known={prepare.data} />
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isRight) return;
    const action = {
      kind: 'payment.refund' as const,
      registrationId: id,
      amountPaise,
      cancelTicket,
    };
    prepare.mutate({ eventId, action, reason });
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">Give money back to {name}</h3>
      <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
        <TextField
          label="How much, in ₹"
          inputMode="decimal"
          value={amount}
          error={isRight ? undefined : `Between ₹1 and ${formatPaise(left)}`}
          onChange={({ target }) => setAmount(target.value)}
        />
        <TextField
          label="Why"
          value={reason}
          maxLength={1000}
          onChange={({ target }) => setReason(target.value)}
        />
      </div>
      {isConfirmed && (
        <Check
          label="Cancel the ticket as well"
          checked={cancelTicket}
          onChange={setCancelTicket}
        />
      )}
      {prepare.error && (
        <p role="alert" className="text-destructive">
          {prepare.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!isRight || prepare.isPending}>
          Look at it first
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
