import { useId, type ComponentProps } from 'react';
import { Input } from './ui/input';
import { Label } from './ui/label';

type Props = ComponentProps<typeof Input> & { label: string; error?: string | undefined };

/** An input with its label and its own error, tied together for screen readers. */
export function TextField({ label, error, className, ...input }: Props) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      <Input
        id={id}
        aria-invalid={!!error}
        {...(error && { 'aria-describedby': `${id}-error` })}
        {...input}
      />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
