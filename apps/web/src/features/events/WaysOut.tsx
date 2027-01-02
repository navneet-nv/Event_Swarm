import { toLocal, type Event, type Room, type Session, type Way } from '@elswarm/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Check } from '@/components/Check';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui/button';
import { useFindWays, useProposeWay } from './api';
import { formatTime } from './format';

const AIMS: Record<Way['aims'][number], string> = {
  fewest: 'Fewest changes',
  shortest: 'Shortest delay',
  same_rooms: 'Everybody stays in their room',
};
const DELAYS = [15, 30, 45, 60, 90, 120];
/** Where it was dropped on the board. Without it, somebody says how late it is. */
export type Wish = { startsAt: string; roomId: string | null };

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type Props = {
  orgId: string;
  event: Event;
  session: Session;
  sessions: Session[];
  rooms: Room[];
  wish?: Wish;
  onClose: () => void;
};

/** What else would have to move. Somebody chooses, and it still needs an approval after that. */
export function WaysOut({ orgId, event, session, sessions, rooms, wish, onClose }: Props) {
  const navigate = useNavigate();
  const [minutes, setMinutes] = useState('30');
  const [keep, setKeep] = useState<string[]>([]);
  const find = useFindWays(orgId, event.id);
  const propose = useProposeWay(orgId, event.id);
  const { timezone } = event;
  const day = (iso: string) => toLocal(iso, timezone).slice(0, 10);
  const startsAt =
    wish?.startsAt ??
    new Date(Date.parse(session.startsAt) + Number(minutes) * 60_000).toISOString();
  const others = sessions.filter(
    ({ id, status, startsAt: start }) =>
      id !== session.id && status === 'published' && day(start) === day(startsAt),
  );
  const roomName = (id: string | null) => rooms.find((one) => one.id === id)?.name ?? 'No room';
  const time = (iso: string) => formatTime(iso, timezone);
  const search = () =>
    find.mutate({
      sessionId: session.id,
      startsAt,
      ...(wish && { roomId: wish.roomId }),
      keep,
    });
  const prepare = (way: Way, scheduleVersion: number) =>
    propose.mutate(
      {
        scheduleVersion,
        way,
        reason: wish
          ? `“${session.title}” should be at ${time(startsAt)} in ${roomName(wish.roomId)}.`
          : `“${session.title}” is ${minutes} minutes late.`,
      },
      {
        onSuccess: () => {
          toast.success('It waits for an approval now.');
          void navigate(`/app/orgs/${orgId}/proposals`);
        },
      },
    );
  const error = find.error ?? propose.error;
  return (
    <section
      aria-label={`Ways for ${session.title}`}
      className="space-y-4 rounded-lg border border-primary p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">
            {wish
              ? `“${session.title}” at ${time(startsAt)} in ${roomName(wish.roomId)}`
              : `“${session.title}” is late`}
          </h2>
          <p className="text-sm text-muted-foreground">
            We work out what else has to move, so that nothing and nobody is in two places.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {!wish && (
        <SelectField
          label="How late?"
          className="w-48"
          value={minutes}
          options={DELAYS.map((one) => ({ value: String(one), text: `${one} minutes` }))}
          onChange={({ target }) => setMinutes(target.value)}
        />
      )}
      {others.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            What must stay where it is ({keep.length})
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {others.map(({ id, title, startsAt: start }) => (
              <Check
                key={id}
                label={`${time(start)} ${title}`}
                checked={keep.includes(id)}
                onChange={(checked) =>
                  setKeep(checked ? [...keep, id] : keep.filter((one) => one !== id))
                }
              />
            ))}
          </div>
        </details>
      )}
      <Button disabled={find.isPending} onClick={search}>
        {find.data ? 'Work it out again' : 'Find ways'}
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
      <div role="status" className="space-y-3">
        {find.data?.options.length === 0 && <p>There is no way. {find.data.unless}</p>}
        {find.data?.options.map((way) => (
          <article key={way.aims.join()} className="space-y-2 rounded-md border p-3">
            <h3 className="font-medium">{way.aims.map((aim) => AIMS[aim]).join(' · ')}</h3>
            <p className="text-sm text-muted-foreground">
              {[
                `${plural(way.changes.length, 'session moves', 'sessions move')}`,
                `${way.delayMinutes} minutes later in all`,
                way.roomChanges > 0 && `${plural(way.roomChanges, 'other room', 'other rooms')}`,
                way.dayEndsAt && `the day ends at ${time(way.dayEndsAt)}`,
                way.affected > 0 &&
                  `${plural(way.affected, 'person has', 'people have')} chosen one of them`,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
            <ul className="space-y-1 text-sm">
              {way.changes.map(({ sessionId, title, before, after }) => (
                <li key={sessionId}>
                  <span className="font-medium">{title}</span>:{' '}
                  <s className="text-muted-foreground">
                    {time(before.startsAt)}, {roomName(before.roomId)}
                  </s>{' '}
                  → {time(after.startsAt)}–{time(after.endsAt)}, {roomName(after.roomId)}
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              variant="outline"
              disabled={propose.isPending}
              aria-label={`Prepare this one: ${way.aims.map((aim) => AIMS[aim]).join(', ')}`}
              onClick={() => prepare(way, find.data.scheduleVersion)}
            >
              Prepare this one
            </Button>
          </article>
        ))}
      </div>
    </section>
  );
}
