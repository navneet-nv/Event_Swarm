import type { Event, Room, ScheduleDiff, ScheduleVersion } from '@elswarm/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { useSchedule, useScheduleChanges, useVersionDiff, useVersions } from './api';
import { formatDay, formatTime } from './format';

type Content = ScheduleDiff['data'][number]['then'];

function describe(content: Content, { timezone }: Event, rooms: Room[]): string {
  if (!content) return 'Not there';
  const { title, startsAt, endsAt, roomId, people, status } = content;
  const room =
    rooms.find(({ id }) => id === roomId)?.name ?? (roomId ? 'A deleted room' : 'No room');
  return [
    title,
    `${formatDay(startsAt, timezone)}, ${formatTime(startsAt, timezone)}–${formatTime(endsAt, timezone)}`,
    room,
    people.map(({ name }) => name).join(', '),
    status,
  ]
    .filter(Boolean)
    .join(' · ');
}

type DiffProps = { orgId: string; event: Event; rooms: Room[]; number: number };

function Difference({ orgId, event, rooms, number }: DiffProps) {
  const diff = useVersionDiff(orgId, event.id, number);
  const { restore } = useScheduleChanges(orgId, event.id);
  return (
    <QueryState query={diff}>
      {(list) =>
        list.length === 0 ? (
          <p className="text-sm">The schedule is the same now.</p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-3 text-sm">
              {list.map(({ sessionId, then, now }) => (
                <li key={sessionId} className="space-y-1 border-l-2 border-primary pl-3">
                  <p>
                    <strong>Then:</strong> {describe(then, event, rooms)}
                  </p>
                  <p>
                    <strong>Now:</strong> {describe(now, event, rooms)}
                  </p>
                </li>
              ))}
            </ul>
            <ConfirmButton
              size="sm"
              disabled={restore.isPending}
              question={`Go back to version ${number}?`}
              consequence={`${list.length === 1 ? 'One session changes' : `${list.length} sessions change`}. You can undo it here in the same way.`}
              action="Go back to it"
              onConfirm={() =>
                restore.mutate(
                  { number, scheduleVersion: event.scheduleVersion },
                  {
                    onSuccess: () =>
                      toast.success(`The schedule is as it was at version ${number}`),
                    onError: (error) => toast.error(error.message),
                  },
                )
              }
            >
              Go back to version {number}
            </ConfirmButton>
          </div>
        )
      }
    </QueryState>
  );
}

function VersionRow({
  version,
  ...diff
}: Omit<DiffProps, 'number'> & { version: ScheduleVersion }) {
  const [isOpen, setOpen] = useState(false);
  const { number, at, by, summary, restoredFrom } = version;
  const when = `${formatDay(at, diff.event.timezone)}, ${formatTime(at, diff.event.timezone)}`;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">
            Version {number}
            {restoredFrom !== null && `: back to version ${restoredFrom}`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {by}, {when}
          </p>
          <ul className="text-sm">
            {summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={isOpen}
          aria-label={`Compare with now: version ${number}`}
          onClick={() => setOpen(!isOpen)}
        >
          Compare with now
        </Button>
      </div>
      {isOpen && <Difference {...diff} number={number} />}
    </li>
  );
}

export function HistoryPage() {
  const { orgId = '', eventId = '' } = useParams();
  const schedule = useSchedule(orgId, eventId);
  const versions = useVersions(orgId, eventId);
  return (
    <QueryState query={schedule}>
      {({ event, rooms }) => (
        <div className="space-y-8">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">History of the schedule</h1>
          </div>
          <QueryState query={versions}>
            {({ pages }) => {
              const list = pages.flatMap(({ data }) => data);
              if (list.length === 0) return <p>Nothing has changed yet.</p>;
              return (
                <>
                  <ol className="divide-y rounded-lg border">
                    {list.map((version) => (
                      <VersionRow
                        key={version.number}
                        version={version}
                        orgId={orgId}
                        event={event}
                        rooms={rooms}
                      />
                    ))}
                  </ol>
                  {versions.hasNextPage && (
                    <Button variant="outline" onClick={() => void versions.fetchNextPage()}>
                      Show older ones
                    </Button>
                  )}
                </>
              );
            }}
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
