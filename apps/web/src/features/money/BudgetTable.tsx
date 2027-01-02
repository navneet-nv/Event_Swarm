import { formatPaise, parseRupees, type Budget, type BudgetLine } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import type { MoneyChanges } from './api';

type Figures = Omit<BudgetLine, 'id' | 'name' | 'version'>;

/** How much of a part is gone. Every number in it is also written beside it. */
function Meter({ plannedPaise, paidPaise, approvedPaise, leftPaise }: Figures) {
  const whole = Math.max(plannedPaise, paidPaise + approvedPaise);
  const share = (paise: number) => `${whole === 0 ? 0 : (paise / whole) * 100}%`;
  const isOver = leftPaise < 0;
  return (
    <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-accent">
      {paidPaise > 0 && (
        <span
          title={`Paid: ${formatPaise(paidPaise)}`}
          style={{ width: share(paidPaise) }}
          className={isOver ? 'bg-destructive' : 'bg-primary'}
        />
      )}
      {approvedPaise > 0 && (
        <span
          title={`Approved, not paid yet: ${formatPaise(approvedPaise)}`}
          style={{ width: share(approvedPaise) }}
          className={isOver ? 'bg-destructive/55' : 'bg-primary/55'}
        />
      )}
    </div>
  );
}

function Line({ name, figures }: { name: string; figures: Figures }) {
  const { plannedPaise, requestedPaise, approvedPaise, paidPaise, leftPaise } = figures;
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-medium wrap-anywhere">{name}</span>
        <span className={leftPaise < 0 ? 'text-destructive' : ''}>
          {leftPaise < 0 ? (
            <>⚠ {formatPaise(-leftPaise)} more than planned</>
          ) : (
            <>
              <strong>{formatPaise(leftPaise)}</strong> left of {formatPaise(plannedPaise)}
            </>
          )}
        </span>
      </div>
      <Meter {...figures} />
      <p className="text-sm text-muted-foreground">
        {formatPaise(paidPaise)} paid · {formatPaise(approvedPaise)} approved
        {requestedPaise > 0 && ` · ${formatPaise(requestedPaise)} asked for`}
      </p>
    </div>
  );
}

type FormProps = {
  line?: BudgetLine;
  isSaving: boolean;
  onSave: (values: { name: string; plannedPaise: number }, done: () => void) => void;
  onCancel?: () => void;
};
function LineForm({ line, isSaving, onSave, onCancel }: FormProps) {
  const [name, setName] = useState(line?.name ?? '');
  const [amount, setAmount] = useState(line ? String(line.plannedPaise / 100) : '');
  const plannedPaise = parseRupees(amount);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (plannedPaise === null) return;
    onSave({ name, plannedPaise }, () => {
      setName('');
      setAmount('');
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-1 flex-wrap items-end gap-2">
      <TextField
        label="Part of the budget"
        placeholder="Food"
        className="min-w-40 flex-1"
        value={name}
        maxLength={80}
        onChange={({ target }) => setName(target.value)}
      />
      <TextField
        label="Planned, in ₹"
        inputMode="decimal"
        className="w-32"
        value={amount}
        onChange={({ target }) => setAmount(target.value)}
      />
      <Button
        type="submit"
        variant="outline"
        disabled={!name.trim() || plannedPaise === null || isSaving}
      >
        {line ? 'Save' : 'Add'}
      </Button>
      {onCancel && (
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </form>
  );
}

const showError = { onError: (error: Error) => toast.error(error.message) };
type Props = { budget: Budget; changes: MoneyChanges; mayDecide: boolean };

export function BudgetTable({ budget, changes, mayDecide }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const { lines } = budget;
  const isUsed = ({ requestedPaise, approvedPaise, paidPaise }: BudgetLine) =>
    requestedPaise + approvedPaise + paidPaise > 0;
  return (
    <section aria-labelledby="parts" className="space-y-4">
      <h2 id="parts" className="display text-xl">
        Where it goes
      </h2>
      {lines.length === 0 && (
        <p>
          {mayDecide
            ? 'Divide the budget into parts, such as food, prizes and printing.'
            : 'There is no budget yet. Somebody from finance makes one.'}
        </p>
      )}
      {lines.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {lines.map((line) => (
            <li key={line.id} className="flex flex-wrap items-center gap-4 p-4">
              {editing === line.id ? (
                <LineForm
                  line={line}
                  isSaving={changes.updateLine.isPending}
                  onSave={(values) =>
                    changes.updateLine.mutate(
                      { id: line.id, version: line.version, ...values },
                      { ...showError, onSuccess: () => setEditing(null) },
                    )
                  }
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <>
                  <Line name={line.name} figures={line} />
                  {mayDecide && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Change: ${line.name}`}
                        onClick={() => setEditing(line.id)}
                      >
                        Change
                      </Button>
                      {!isUsed(line) && (
                        <ConfirmButton
                          size="sm"
                          variant="outline"
                          aria-label={`Remove: ${line.name}`}
                          question={`Remove “${line.name}” from the budget?`}
                          consequence="Nothing was bought from it. This cannot be undone."
                          action="Remove"
                          onConfirm={() => changes.removeLine.mutate(line.id, showError)}
                        >
                          Remove
                        </ConfirmButton>
                      )}
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {mayDecide && (
        <LineForm
          isSaving={changes.addLine.isPending}
          onSave={(values, done) =>
            changes.addLine.mutate(values, { ...showError, onSuccess: done })
          }
        />
      )}
    </section>
  );
}
