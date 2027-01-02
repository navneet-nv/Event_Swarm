import { useId, type ComponentProps } from 'react';
import { Label } from './ui/label';
import { NativeSelect } from './ui/native-select';

type Props = Omit<ComponentProps<typeof NativeSelect>, 'id'> & {
  label: string;
  error?: string | undefined;
  options: readonly { value: string; text: string }[];
};

/** A choice from a short list, with its label and its own error. */
export function SelectField({ label, error, options, className, ...select }: Props) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5">
        {label}
      </Label>
      <NativeSelect
        id={id}
        aria-invalid={!!error}
        {...(error && { 'aria-describedby': `${id}-error` })}
        {...select}
      >
        {options.map(({ value, text }) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </NativeSelect>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
