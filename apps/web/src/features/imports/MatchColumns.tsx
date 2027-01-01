import { IMPORT_FIELDS, type CheckImport, type Import } from '@elswarm/shared';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';

type Props = { data: Import; isSaving: boolean; onCheck: (body: CheckImport) => void };

/** Which column is which. Starts with our guess, or with what was chosen before. */
export function MatchColumns({ data, isSaving, onCheck }: Props) {
  const id = useId();
  const { kind, header, examples } = data;
  const [columns, setColumns] = useState<Record<string, number>>(data.columns);
  const [isDayFirst, setDayFirst] = useState(data.isDayFirst);
  const fields = IMPORT_FIELDS[kind];
  const missing = fields.filter(({ name, isNeeded }) => isNeeded && columns[name] === undefined);
  const isTwice = new Set(Object.values(columns)).size < Object.keys(columns).length;
  const problem = missing.length
    ? `Choose a column for: ${missing.map(({ label }) => label).join(', ')}.`
    : isTwice
      ? 'A column can only be used once.'
      : null;

  const choose = (name: string, value: string) =>
    setColumns(({ [name]: _, ...rest }) =>
      value === '' ? rest : { ...rest, [name]: Number(value) },
    );
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4">
      <h2 id={`${id}-title`} className="display text-xl">
        Which column is which?
      </h2>
      <div className="space-y-4">
        {fields.map(({ name, label, isNeeded }) => {
          const column = columns[name];
          const values = column === undefined ? [] : examples.map((row) => row[column] ?? '');
          return (
            <div
              key={name}
              className="grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_16rem_1fr]"
            >
              <Label htmlFor={`${id}-${name}`}>
                {label}
                {isNeeded ? '' : ' (optional)'}
              </Label>
              <NativeSelect
                id={`${id}-${name}`}
                className="w-full"
                value={column ?? ''}
                onChange={(event) => choose(name, event.target.value)}
              >
                <option value="">Not in this file</option>
                {header.map((title, number) => (
                  <option key={number} value={number}>
                    {title}
                  </option>
                ))}
              </NativeSelect>
              <p className="truncate text-sm text-muted-foreground">
                {values.filter(Boolean).join(' · ')}
              </p>
            </div>
          );
        })}
        {kind === 'schedule' && (
          <div className="grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_16rem]">
            <Label htmlFor={`${id}-order`}>A date like 03/04/2027 is</Label>
            <NativeSelect
              id={`${id}-order`}
              className="w-full"
              value={String(isDayFirst)}
              onChange={(event) => setDayFirst(event.target.value === 'true')}
            >
              <option value="true">3 April (day first)</option>
              <option value="false">4 March (month first)</option>
            </NativeSelect>
          </div>
        )}
      </div>
      {problem && <p role="status">{problem}</p>}
      <Button
        disabled={isSaving || problem !== null}
        onClick={() => onCheck({ columns, isDayFirst })}
      >
        Check the rows
      </Button>
    </section>
  );
}
