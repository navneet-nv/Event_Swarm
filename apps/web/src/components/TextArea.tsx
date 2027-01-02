import { useId, type ComponentProps } from 'react';
import { Label } from './ui/label';

type Props = Omit<ComponentProps<'textarea'>, 'id' | 'className'> & {
  label: string;
  /** Help that belongs to the field, for screen readers as well. */
  hint?: string;
};

/** A field for longer texts with its label. */
export function TextArea({ label, hint, ...field }: Props) {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      <textarea
        id={id}
        rows={4}
        {...(hint && { 'aria-describedby': `${id}-hint` })}
        {...field}
        className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
