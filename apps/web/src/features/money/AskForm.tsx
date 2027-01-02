import { formatPaise, parseRupees, type BudgetLine } from '@elswarm/shared';
import { useId, useState, type FormEvent } from 'react';
import { SelectField } from '@/components/SelectField';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { MoneyChanges } from './api';

type Props = { lines: BudgetLine[]; changes: MoneyChanges };

/** Asks for money. A photo can fill in the form, and nothing is sent before somebody has looked at it. */
export function AskForm({ lines, changes }: Props) {
  const { ask, send, read } = changes;
  const photo = useId();
  const [title, setTitle] = useState('');
  const [vendor, setVendor] = useState('');
  const [amount, setAmount] = useState('');
  const [lineId, setLineId] = useState('');
  const [receipt, setReceipt] = useState<{ id: string; name: string } | null>(null);
  const [isGuess, setGuess] = useState(false);
  /** A new input after each request: the browser would go on showing the name of the last file. */
  const [round, setRound] = useState(0);
  const part = lines.find(({ id }) => id === lineId);
  const amountPaise = parseRupees(amount);
  const isTooMuch = part && amountPaise !== null && amountPaise > part.leftPaise;
  const error = send.error ?? read.error ?? ask.error;
  const isBusy = send.isPending || read.isPending;

  const take = async (file: File | undefined) => {
    if (!file) return;
    for (const one of [send, read, ask]) one.reset();
    setReceipt(null);
    try {
      const id = await send.mutateAsync(file);
      setReceipt({ id, name: file.name });
      // A PDF is kept as a receipt, and only a photo can be read
      if (!file.type.startsWith('image/')) return;
      const guess = await read.mutateAsync(id);
      setTitle(guess.title);
      setVendor(guess.vendor);
      setAmount(guess.amountPaise === null ? '' : String(guess.amountPaise / 100));
      setGuess(true);
    } catch {
      // Shown below. What was typed stays, and the form works without a photo.
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!part || !amountPaise) return;
    ask.mutate(
      { title, vendor, lineId, amountPaise, receiptId: receipt?.id ?? null },
      {
        onSuccess: () => {
          setTitle('');
          setVendor('');
          setAmount('');
          setReceipt(null);
          setGuess(false);
          setRound(round + 1);
        },
      },
    );
  };
  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1.5">
        <Label htmlFor={photo}>Photo of the receipt or the offer (optional)</Label>
        <input
          key={round}
          id={photo}
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          disabled={isBusy}
          // The same file can be chosen again after a mistake
          onClick={(event) => (event.currentTarget.value = '')}
          onChange={(event) => void take(event.target.files?.[0])}
          className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
        />
        <p role="status" className="min-h-5 text-sm">
          {send.isPending && 'Sending the photo…'}
          {read.isPending && 'Reading the photo…'}
          {!isBusy && receipt && `${receipt.name} goes with it.`}
          {!isBusy && isGuess && (
            <strong> An AI has filled in the form. Compare each field with the photo.</strong>
          )}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="What is it?"
          value={title}
          maxLength={200}
          onChange={({ target }) => setTitle(target.value)}
        />
        <TextField
          label="From whom? (optional)"
          value={vendor}
          maxLength={200}
          onChange={({ target }) => setVendor(target.value)}
        />
        <TextField
          label="Amount in ₹"
          inputMode="decimal"
          value={amount}
          onChange={({ target }) => setAmount(target.value)}
        />
        <SelectField
          label="Part of the budget"
          value={lineId}
          options={[
            { value: '', text: 'Choose one' },
            ...lines.map(({ id, name }) => ({ value: id, text: name })),
          ]}
          onChange={({ target }) => setLineId(target.value)}
        />
      </div>
      {part && (
        <p className={`text-sm ${isTooMuch ? 'text-destructive' : 'text-muted-foreground'}`}>
          {part.leftPaise < 0
            ? `${part.name} is ${formatPaise(-part.leftPaise)} over its budget already.`
            : `${formatPaise(part.leftPaise)} is left for ${part.name}.`}
          {isTooMuch && ' Finance has to write down a reason to approve this.'}
        </p>
      )}
      <Button
        type="submit"
        disabled={!title.trim() || !part || !amountPaise || isBusy || ask.isPending}
      >
        Ask for it
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
    </form>
  );
}
