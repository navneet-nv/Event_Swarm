import { formatPaise, type BudgetLine, type Expense, type ExpenseStatus } from '@elswarm/shared';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { MoneyChanges } from './api';

const STATUS: Record<ExpenseStatus, string> = {
  requested: 'Waits for a decision',
  approved: 'Approved, not paid',
  paid: 'Paid',
  declined: 'Declined',
};
const showError = { onError: (error: Error) => toast.error(error.message) };
/** Today as somebody at this computer would write it down. */
const today = () => new Date().toLocaleDateString('en-CA');

type Props = {
  expense: Expense;
  line: BudgetLine | undefined;
  changes: MoneyChanges;
  mayDecide: boolean;
};
function Row({ expense, line, changes, mayDecide }: Props) {
  const { id, version, title, vendor, amountPaise, status, reason } = expense;
  const { requestedBy, decidedBy, paidOn, receiptId } = expense;
  const file = useId();
  const [why, setWhy] = useState('');
  const isOver = !!line && amountPaise > line.leftPaise;
  const { decide, pay, addReceipt, openReceipt } = changes;
  const isBusy = decide.isPending || pay.isPending || addReceipt.isPending;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium wrap-anywhere">
            {title} · {formatPaise(amountPaise)}
          </p>
          <p className="text-sm text-muted-foreground">
            {[line?.name, vendor && `from ${vendor}`, `asked by ${requestedBy}`]
              .filter(Boolean)
              .join(' · ')}
            {decidedBy && ` · decided by ${decidedBy}`}
            {paidOn && ` · paid on ${paidOn}`}
          </p>
          {reason && <p className="text-sm wrap-anywhere">“{reason}”</p>}
        </div>
        <Badge variant={status === 'paid' ? 'default' : 'secondary'}>{STATUS[status]}</Badge>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {mayDecide && status === 'requested' && (
          <>
            {isOver && (
              <TextField
                label={`Why is it right, although only ${formatPaise(Math.max(line.leftPaise, 0))} is left?`}
                className="min-w-64 flex-1"
                value={why}
                maxLength={500}
                onChange={({ target }) => setWhy(target.value)}
              />
            )}
            <Button
              size="sm"
              disabled={isBusy || (isOver && why.trim().length < 5)}
              aria-label={`Approve: ${title}`}
              onClick={() =>
                decide.mutate({ id, version, decision: 'approved', reason: why }, showError)
              }
            >
              Approve
            </Button>
          </>
        )}
        {mayDecide && status === 'approved' && (
          <Button
            size="sm"
            disabled={isBusy}
            aria-label={`Mark as paid: ${title}`}
            onClick={() => pay.mutate({ id, version, paidOn: today() }, showError)}
          >
            Mark as paid
          </Button>
        )}
        {mayDecide && (status === 'requested' || status === 'approved') && (
          <ConfirmButton
            size="sm"
            variant="outline"
            disabled={isBusy}
            aria-label={`Decline: ${title}`}
            question={`Decline “${title}”?`}
            consequence={
              status === 'approved'
                ? 'The money goes back into the budget. Call off the order yourself.'
                : 'It can be asked for again.'
            }
            action="Decline"
            onConfirm={() =>
              decide.mutate({ id, version, decision: 'declined', reason: why }, showError)
            }
          >
            Decline
          </ConfirmButton>
        )}
        {receiptId ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Download the receipt: ${title}`}
            onClick={() => openReceipt.mutate(id, showError)}
          >
            Receipt
          </Button>
        ) : (
          status !== 'declined' && (
            <Button size="sm" variant="outline" asChild>
              <label htmlFor={file} className="cursor-pointer has-focus-visible:ring-2">
                {addReceipt.isPending ? 'Sending…' : 'Add a receipt'}
                <input
                  id={file}
                  type="file"
                  aria-label={`Add a receipt: ${title}`}
                  accept="image/jpeg,image/png,application/pdf"
                  className="sr-only"
                  disabled={isBusy}
                  onClick={(event) => (event.currentTarget.value = '')}
                  onChange={({ target }) => {
                    const [chosen] = target.files ?? [];
                    if (chosen) addReceipt.mutate({ id, version, file: chosen }, showError);
                  }}
                />
              </label>
            </Button>
          )
        )}
      </div>
    </li>
  );
}

type ListProps = Pick<Props, 'changes' | 'mayDecide'> & {
  expenses: Expense[];
  lines: BudgetLine[];
};
export function ExpenseList({ expenses, lines, changes, mayDecide }: ListProps) {
  if (expenses.length === 0) return <p>Nothing was asked for yet.</p>;
  // What needs somebody comes first
  const open = (one: Expense) => (one.status === 'requested' ? 0 : 1);
  return (
    <ul aria-label="What is bought" className="divide-y rounded-lg border">
      {expenses
        .toSorted((a, b) => open(a) - open(b))
        .map((expense) => (
          <Row
            key={`${expense.id}:${expense.version}`}
            expense={expense}
            line={lines.find(({ id }) => id === expense.lineId)}
            changes={changes}
            mayDecide={mayDecide}
          />
        ))}
    </ul>
  );
}
