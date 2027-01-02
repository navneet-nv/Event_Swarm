import { useId } from 'react';
import { Label } from './ui/label';

type Props = { label: string; checked: boolean; onChange: (checked: boolean) => void };

/** A box to tick, with its label. */
export function Check({ label, checked, onChange }: Props) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <Label htmlFor={id} className="leading-5">
        {label}
      </Label>
    </div>
  );
}
