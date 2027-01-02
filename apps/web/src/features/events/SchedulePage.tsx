import { can, type Event, type Room, type Session } from '@elswarm/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { PART_NAMES } from '@/features/people/PeoplePicker';
import { AboutForm } from './AboutForm';
import { AddRoomForm } from './AddRoomForm';
import { useRemoveEvent, useSchedule, useScheduleChanges } from './api';
import { byDay, formatTime } from './format';
import { SessionForm } from './SessionForm';

type Changes = ReturnType<typeof useScheduleChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };

const NEXT: Record<Session['status'], { label: string; status: Session['status'] }> = {
  draft: { label: 'Publish', status: 'published' },
  published: { label: 'Cancel', status: 'cancelled' },
  cancelled: { label: 'Back to draft', status: 'draft' },
};

type RowProps = {
  orgId: string;
  event: Event;
  session: Session;
  rooms: Room[];
  /** null for somebody who may only look. */
  changes: Changes | null;
};

function SessionRow({ orgId, event, session, rooms, changes }: RowProps) {
  const [isEditing, setEditing] = useState(false);
  const { id, title, status, version, startsAt, endsAt, people, audience } = session;
  if (isEditing && changes) {
    return (
      <li className="p-4">
        <SessionForm
          orgId={orgId}
          event={event}
          rooms={rooms}
          session={session}
          isSaving={changes.updateSession.isPending}
          error={changes.updateSession.error}
          onSave={(values) =>
            changes.updateSession.mutate(
              { id, version, ...values },
              { onSuccess: () => setEditing(false) },
            )
          }
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }
  const next = NEXT[status];
  const room = rooms.find((candidate) => candidate.id === session.roomId);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
      <span className="w-28 tabular-nums">
        {formatTime(startsAt, event.timezone)}–{formatTime(endsAt, event.timezone)}
      </span>
      <span className="min-w-40 flex-1">
        <span className={status === 'cancelled' ? 'font-medium line-through' : 'font-medium'}>
          {title}
        </span>
        {people.length > 0 && (
          <span className="block text-sm">
            {people
              .map(({ name, part }) =>
                part === 'speaker' ? name : `${name} (${PART_NAMES[part].toLowerCase()})`,
              )
              .join(', ')}
          </span>
        )}
        <span className="block text-sm text-muted-foreground">
          {room?.name ?? 'No room yet'}
          {audience && ` · for ${audience}`}
        </span>
      </span>
      <Badge variant={status === 'published' ? 'default' : 'secondary'}>{status}</Badge>
      {changes && (
        <span className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Edit: ${title}`}
            onClick={() => {
              changes.updateSession.reset();
              setEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={changes.updateSession.isPending}
            aria-label={`${next.label}: ${title}`}
            onClick={() =>
              changes.updateSession.mutate({ id, version, status: next.status }, showError)
            }
          >
            {next.label}
          </Button>
          <ConfirmButton
            variant="outline"
            size="sm"
            aria-label={`Delete: ${title}`}
            question={`Delete “${title}”?`}
            consequence="It leaves the schedule. You can bring it back from the history."
            action="Delete"
            onConfirm={() => changes.removeSession.mutate(id, showError)}
          >
            Delete
          </ConfirmButton>
        </span>
      )}
    </li>
  );
}

const STATUS_TEXT: Record<Event['status'], string> = {
  draft: 'A draft. Only your organisation can see it.',
  published:
    'Public. Everybody with the link can see the schedule and the names in it, but no drafts.',
  archived: 'Over and put away.',
};

function EventStatus({ orgId, event, changes }: { orgId: string; event: Event; changes: Changes }) {
  const remove = useRemoveEvent(orgId, event.id);
  const navigate = useNavigate();
  const set = (status: Event['status']) =>
    changes.updateEvent.mutate({ version: event.version, status }, showError);
  return (
    <section aria-labelledby="status" className="space-y-3 border-t pt-6">
      <h2 id="status" className="display text-xl">
        This event
      </h2>
      <p>{STATUS_TEXT[event.status]}</p>
      {event.status === 'published' && event.slug && (
        <p>
          <a href={`/e/${event.slug}`} target="_blank" rel="noreferrer" className="underline">
            Open the public page
          </a>
        </p>
      )}
      <AboutForm key={event.version} event={event} changes={changes} />
      <div className="flex flex-wrap gap-2">
        {event.status !== 'published' && (
          <ConfirmButton
            question={`Publish ${event.name}?`}
            consequence="Everybody with the link will see the schedule with its published sessions and the names of the people in them. Drafts stay hidden."
            action="Publish"
            onConfirm={() => set('published')}
          >
            Publish event
          </ConfirmButton>
        )}
        {event.status === 'published' && (
          <>
            <Button variant="outline" onClick={() => set('draft')}>
              Make it a draft
            </Button>
            <Button variant="outline" onClick={() => set('archived')}>
              Archive
            </Button>
          </>
        )}
        {event.status === 'draft' && (
          <ConfirmButton
            variant="destructive"
            question={`Delete ${event.name}?`}
            consequence="Its rooms, sessions and history go too. This cannot be undone. People stay."
            action="Delete event"
            onConfirm={() =>
              remove.mutate(undefined, {
                ...showError,
                onSuccess: () => void navigate(`/app/orgs/${orgId}`, { replace: true }),
              })
            }
          >
            Delete event
          </ConfirmButton>
        )}
      </div>
    </section>
  );
}

export function SchedulePage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const changes = useScheduleChanges(orgId, eventId);
  const mayEdit = !!organization.data && can(organization.data.role, 'event:edit');
  const mayCheckIn = !!organization.data && can(organization.data.role, 'people:check-in');

  return (
    <QueryState query={schedule}>
      {({ event, rooms, sessions }) => (
        <div className="space-y-8">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {organization.data?.name ?? 'All events'}
            </Link>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="display text-3xl">{event.name}</h1>
              {!mayEdit && mayCheckIn && (
                <Button asChild variant="outline" size="sm">
                  <Link to="check-in">Check-in</Link>
                </Button>
              )}
              {mayEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to="assistant">Assistant</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="tickets">Tickets</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="check-in">Check-in</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="messages">Messages</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="calls">Calls</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="helpline">Helpline</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="import">Import</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="history">History</Link>
                  </Button>
                </div>
              )}
            </div>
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
                    orgId={orgId}
                    event={event}
                    session={session}
                    rooms={rooms}
                    changes={mayEdit ? changes : null}
                  />
                ))}
              </ul>
            </section>
          ))}

          {mayEdit && (
            <>
              <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
                <section aria-labelledby="new-session" className="space-y-4">
                  <h2 id="new-session" className="display text-xl">
                    New session
                  </h2>
                  <SessionForm
                    orgId={orgId}
                    event={event}
                    rooms={rooms}
                    isSaving={changes.addSession.isPending}
                    error={changes.addSession.error}
                    onSave={(values, done) =>
                      changes.addSession.mutate(values, { onSuccess: done })
                    }
                  />
                </section>
                <AddRoomForm rooms={rooms} add={changes.addRoom} remove={changes.removeRoom} />
              </div>
              <EventStatus orgId={orgId} event={event} changes={changes} />
            </>
          )}
        </div>
      )}
    </QueryState>
  );
}
