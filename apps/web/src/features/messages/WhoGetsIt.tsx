import type { Event, Session } from '@elswarm/shared';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { formatTime } from '@/features/events/format';

export type Audience =
  | { kind: 'schedule' }
  | { kind: 'tickets' }
  /** The people of these sessions. */
  | { kind: 'sessions'; ids: string[] };

/** The IDs of the people in an audience. Who has a ticket is not in the schedule, so it is asked for. */
export function peopleOf(
  sessions: Session[],
  audience: Audience,
  holders: string[] = [],
): string[] {
  if (audience.kind === 'tickets') return holders;
  const list =
    audience.kind === 'sessions'
      ? sessions.filter(({ id }) => audience.ids.includes(id))
      : sessions;
  return [...new Set(list.flatMap(({ people }) => people.map(({ personId }) => personId)))];
}

type WhoProps = {
  question: string;
  event: Event;
  sessions: Session[];
  value: Audience;
  onChange: (value: Audience) => void;
  /** Everybody with a ticket can be chosen as well. */
  hasTickets?: boolean;
};

export function WhoGetsIt(props: WhoProps) {
  const { question, event, sessions, value, onChange, hasTickets = false } = props;
  const name = useId();
  const choices: { label: string; set: Audience }[] = [
    { label: 'Everybody in the schedule', set: { kind: 'schedule' } },
    { label: 'The people of some sessions', set: { kind: 'sessions', ids: [] } },
    ...(hasTickets
      ? [{ label: 'Everybody with a ticket', set: { kind: 'tickets' as const } }]
      : []),
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{question}</legend>
      {choices.map(({ label, set }) => (
        <Label key={label} className="font-normal">
          <input
            type="radio"
            name={name}
            checked={value.kind === set.kind}
            onChange={() => onChange(set)}
            className="size-4 accent-primary"
          />
          {label}
        </Label>
      ))}
      {value.kind === 'sessions' && (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
          {sessions.map(({ id, title, startsAt, people }) => (
            <Label key={id} className="font-normal">
              <input
                type="checkbox"
                disabled={people.length === 0}
                checked={value.ids.includes(id)}
                onChange={({ target }) =>
                  onChange({
                    kind: 'sessions',
                    ids: target.checked
                      ? [...value.ids, id]
                      : value.ids.filter((other) => other !== id),
                  })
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
