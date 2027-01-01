import { PARTS, type Part } from '@elswarm/shared';
import { XIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useDebounced } from '@/lib/use-debounced';
import { usePeopleSearch, usePersonChanges } from './api';

export type Chosen = { personId: string; name: string; part: Part };
export const PART_NAMES: Record<Part, string> = {
  speaker: 'Speaker',
  host: 'Host',
  judge: 'Judge',
  mentor: 'Mentor',
};

type Props = { orgId: string; value: Chosen[]; onChange: (value: Chosen[]) => void };

/** Finds people by typing, adds somebody new on the spot, and says what each one does. */
export function PeoplePicker({ orgId, value, onChange }: Props) {
  const field = useId();
  const [typed, setTyped] = useState('');
  const q = useDebounced(typed.trim());
  const search = usePeopleSearch(orgId, q);
  const { add } = usePersonChanges(orgId);

  const choose = ({ id, name }: { id: string; name: string }) => {
    onChange([...value, { personId: id, name, part: 'speaker' }]);
    setTyped('');
  };
  const free = (search.data ?? []).filter(({ id }) => !value.some((v) => v.personId === id));
  const isOpen = typed.trim() !== '' && q === typed.trim() && search.data !== undefined;

  return (
    <div role="group" aria-label="People" className="space-y-2">
      <Label htmlFor={field}>Add a person</Label>
      {value.length > 0 && (
        <ul className="space-y-2">
          {value.map(({ personId, name, part }) => (
            <li key={personId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <NativeSelect
                size="sm"
                aria-label={`What ${name} does`}
                value={part}
                onChange={(event) =>
                  onChange(
                    value.map((item) =>
                      item.personId === personId
                        ? { ...item, part: event.target.value as Part }
                        : item,
                    ),
                  )
                }
              >
                {PARTS.map((option) => (
                  <option key={option} value={option}>
                    {PART_NAMES[option]}
                  </option>
                ))}
              </NativeSelect>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Take out ${name}`}
                onClick={() => onChange(value.filter((item) => item.personId !== personId))}
              >
                <XIcon aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={field}
        autoComplete="off"
        placeholder="Type a name"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          // Enter in here chooses; it must not send the half-finished form
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (isOpen && free[0]) choose(free[0]);
        }}
      />
      {isOpen && (
        <ul aria-label="Matches" className="divide-y rounded-lg border">
          {free.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left hover:bg-muted"
                onClick={() => choose(person)}
              >
                {person.name}
                {person.email && (
                  <span className="text-sm text-muted-foreground"> · {person.email}</span>
                )}
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="w-full px-3 py-2 text-left font-medium text-primary hover:bg-muted"
              disabled={add.isPending}
              onClick={() =>
                add.mutate(
                  { name: typed.trim(), email: null, phone: null },
                  { onSuccess: (person) => choose(person) },
                )
              }
            >
              Add “{typed.trim()}” as a new person
            </button>
          </li>
        </ul>
      )}
      {(search.error ?? add.error) && (
        <p role="alert" className="text-sm text-destructive">
          {(search.error ?? add.error)?.message}
        </p>
      )}
    </div>
  );
}
