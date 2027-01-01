import { can, type Room, type Session } from '@elswarm/shared';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useSchedule, useScheduleChanges } from './api';
import { AddRoomForm } from './AddRoomForm';
import { AddSessionForm } from './AddSessionForm';
import { byDay, formatTime } from './format';

const NEXT: Record<Session['status'], { label: string; status: Session['status'] }[]> = {
  draft: [{ label: 'Publish', status: 'published' }],
  published: [
    { label: 'Back to draft', status: 'draft' },
    { label: 'Cancel', status: 'cancelled' },
  ],
  cancelled: [{ label: 'Back to draft', status: 'draft' }],
};

type RowProps = {
  session: Session;
  room: Room | undefined;
  timezone: string;
  changes: ReturnType<typeof useScheduleChanges> | null;
};

function SessionRow({ session, room, timezone, changes }: RowProps) {
  const { id, title, status, version, startsAt, endsAt } = session;
  const save = (next: Session['status']) =>
    changes?.updateSession.mutate(
      { id, version, status: next },
      { onError: (error) => toast.error(error.message) },
    );
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
      <span className="w-28 tabular-nums">
        {formatTime(startsAt, timezone)}–{formatTime(endsAt, timezone)}
      </span>
      <span className="min-w-40 flex-1">
        <span className={status === 'cancelled' ? 'font-medium line-through' : 'font-medium'}>
          {title}
        </span>
        <span className="block text-sm text-muted-foreground">{room?.name ?? 'No room yet'}</span>
      </span>
      <Badge variant={status === 'published' ? 'default' : 'secondary'}>{status}</Badge>
      {changes && (
        <span className="flex gap-2">
          {NEXT[status].map(({ label, status: next }) => (
            <Button
              key={label}
              variant="outline"
              size="sm"
              disabled={changes.updateSession.isPending}
              aria-label={`${label}: ${title}`}
              onClick={() => save(next)}
            >
              {label}
            </Button>
          ))}
        </span>
      )}
    </li>
  );
}

export function SchedulePage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const changes = useScheduleChanges(orgId, eventId);
  const mayEdit = !!organization.data && can(organization.data.role, 'event:edit');

  return (
    <QueryState query={schedule}>
      {({ event, rooms, sessions }) => (
        <div className="space-y-8">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {organization.data?.name ?? 'All events'}
            </Link>
            <h1 className="display text-3xl">{event.name}</h1>
            <p className="text-muted-foreground">All times are in {event.timezone}.</p>
          </div>

          {sessions.length === 0 && <p>No sessions yet.</p>}
          {byDay(sessions, event.timezone).map(([day, list]) => (
            <section key={day} aria-label={day} className="space-y-2">
              <h2 className="display text-xl">{day}</h2>
              <ul className="divide-y rounded-lg border">
                {list.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    room={rooms.find(({ id }) => id === session.roomId)}
                    timezone={event.timezone}
                    changes={mayEdit ? changes : null}
                  />
                ))}
              </ul>
            </section>
          ))}

          {mayEdit && (
            <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
              <AddSessionForm event={event} rooms={rooms} add={changes.addSession} />
              <AddRoomForm rooms={rooms} add={changes.addRoom} />
            </div>
          )}
        </div>
      )}
    </QueryState>
  );
}
