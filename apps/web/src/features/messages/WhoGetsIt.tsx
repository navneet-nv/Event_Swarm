import type { Event, Session } from '@elswarm/shared';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { formatTime } from '@/features/events/format';

/** The IDs of everybody in these sessions, or of everybody in the schedule for null. */
export function peopleOf(sessions: Session[], chosen: string[] | null): string[] {
  const list = chosen ? sessions.filter(({ id }) => chosen.includes(id)) : sessions;
  return [...new Set(list.flatMap(({ people }) => people.map(({ personId }) => personId)))];
}

type WhoProps = {
  question: string;
  event: Event;
  sessions: Session[];
  /** null is everybody in the schedule. */
  value: string[] | null;
  onChange: (value: string[] | null) => void;
};

export function WhoGetsIt({ question, event, sessions, value, onChange }: WhoProps) {
  const name = useId();
  const choices = [
    { label: 'Everybody in the schedule', isOn: value === null, set: null },
    { label: 'The people of some sessions', isOn: value !== null, set: [] },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{question}</legend>
      {choices.map(({ label, isOn, set }) => (
        <Label key={label} className="font-normal">
          <input
            type="radio"
            name={name}
            checked={isOn}
            onChange={() => onChange(set)}
            className="size-4 accent-primary"
          />
          {label}
        </Label>
      ))}
      {value && (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
          {sessions.map(({ id, title, startsAt, people }) => (
            <Label key={id} className="font-normal">
              <input
                type="checkbox"
                disabled={people.length === 0}
                checked={value.includes(id)}
                onChange={({ target }) =>
                  onChange(target.checked ? [...value, id] : value.filter((other) => other !== id))
                }
                className="size-4 accent-primary"
              />
              {formatTime(startsAt, event.timezone)} {title} ({people.length || 'nobody'})
            </Label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
