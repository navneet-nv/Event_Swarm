import { can, type Event, type Room, type Session } from '@elswarm/shared';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { PART_NAMES } from '@/features/people/PeoplePicker';
import { AboutForm } from './AboutForm';
import { AddRoomForm } from './AddRoomForm';
import { Checklist } from './Checklist';
import { CopyEventForm } from './CopyEventForm';
import { useRemoveEvent, useSchedule, useScheduleChanges } from './api';
import { byDay, formatTime } from './format';
import { ScheduleBoard } from './ScheduleBoard';
import { SessionForm } from './SessionForm';
import { WaysOut, type Wish } from './WaysOut';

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
  /** When the page was opened. */
  openedAt: number;
  onLate: () => void;
};

function SessionRow(props: RowProps) {
  const { orgId, event, session, rooms, changes, openedAt, onLate } = props;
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
  const isPlanned = status === 'published' && Date.parse(startsAt) > openedAt;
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
          {isPlanned && (
            <Button variant="outline" size="sm" aria-label={`Late: ${title}`} onClick={onLate}>
              Late?
            </Button>
          )}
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

type DraftsProps = { event: Event; sessions: Session[]; changes: Changes };
/** For a plan that was imported, copied or made from a template. One draft has its own button. */
function PublishDrafts({ event, sessions, changes }: DraftsProps) {
  const count = sessions.filter(({ status }) => status === 'draft').length;
  const { mutate, isPending, error } = changes.publishDrafts;
  if (count < 2) return null;
  return (
    <div className="space-y-2">
      <ConfirmButton
        variant="outline"
        disabled={isPending}
        question={`Publish all ${count} drafts?`}
        consequence={
          event.status === 'published'
            ? 'Everybody with the link to the event sees them at once. One click in the history takes it back.'
            : 'They count as fixed from then on. Visitors see them when the event is public. One click in the history takes it back.'
        }
        action="Publish them"
        onConfirm={() => mutate(event.scheduleVersion)}
      >
        Publish all {count} drafts
      </ConfirmButton>
      {error && (
        <p role="alert" className="text-destructive">
          None was published. {error.message}
        </p>
      )}
    </div>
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
      <CopyEventForm orgId={orgId} event={event} />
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
            consequence="Everything that belongs to it goes too: rooms, sessions, tickets, messages and calls. Tickets stop working, and nobody is told. This cannot be undone. People stay."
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
  const [search, setSearch] = useSearchParams();
  const view = search.get('view') === 'board' ? 'board' : 'list';
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const changes = useScheduleChanges(orgId, eventId);
  const [openedAt] = useState(() => Date.now());
  /** The session for which we look for a way. */
  const [stuck, setStuck] = useState<{ session: Session; wish?: Wish } | null>(null);
  const mayEdit = !!organization.data && can(organization.data.role, 'event:edit');

  return (
    <QueryState query={schedule}>
      {({ event, rooms, sessions }) => (
        <div className="space-y-8">
          <div>
            <h1 className="display text-3xl">{event.name}</h1>
            <p className="text-muted-foreground">All times are in {event.timezone}.</p>
          </div>

          {mayEdit && event.status !== 'archived' && <Checklist orgId={orgId} eventId={eventId} />}
          {mayEdit && <PublishDrafts event={event} sessions={sessions} changes={changes} />}
          {sessions.length === 0 && <p>No sessions yet.</p>}
          {mayEdit && stuck && (
            <WaysOut
              key={`${stuck.session.id} ${stuck.wish?.startsAt ?? ''} ${stuck.wish?.roomId ?? ''}`}
              orgId={orgId}
              event={event}
              rooms={rooms}
              sessions={sessions}
              {...stuck}
              onClose={() => setStuck(null)}
            />
          )}
          {sessions.length > 0 && (
            <div role="group" aria-label="How to show it" className="flex gap-2">
              {(['list', 'board'] as const).map((one) => (
                <Button
                  key={one}
                  size="sm"
                  variant={one === view ? 'default' : 'outline'}
                  aria-pressed={one === view}
                  onClick={() => setSearch(one === 'board' ? { view: 'board' } : {})}
                >
                  {one === 'list' ? 'List' : 'Board'}
                </Button>
              ))}
            </div>
          )}
          {view === 'board' && sessions.length > 0 && (
            <ScheduleBoard
              event={event}
              rooms={rooms}
              sessions={sessions}
              changes={mayEdit ? changes : null}
              onStuck={(session, wish) => setStuck({ session, wish })}
            />
          )}
          {view === 'list' &&
            byDay(sessions, event.timezone).map(([day, list]) => (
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
                      openedAt={openedAt}
                      onLate={() => setStuck({ session })}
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
