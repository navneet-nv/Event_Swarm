import { ChecklistSchema, type Check } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheckIcon, CircleIcon } from 'lucide-react';
import { Link } from 'react-router';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';

/** `to` is a page of the event. What has none is further down on this page. */
const STEPS: Record<Check, { text: (left: number) => string; to?: string }> = {
  rooms: { text: () => 'Add the rooms' },
  sessions: { text: () => 'Plan the sessions, or import them from a table' },
  places: {
    text: (left) =>
      left === 1 ? 'Give 1 session a room' : `Give ${left || 'all'} sessions a room`,
  },
  drafts: {
    text: (left) => (left === 1 ? 'Publish 1 draft' : `Publish ${left || 'the'} drafts`),
  },
  about: { text: () => 'Say what the event is about' },
  public: { text: () => 'Publish the event' },
  tickets: { text: () => 'Open the registration', to: '/tickets' },
  helpline: { text: () => 'Teach the helpline, and switch it on', to: '/helpline' },
  doors: { text: () => 'Add a phone for the door', to: '/check-in' },
};

/** What is left to do. Gone when nothing is left. */
export function Checklist({ orgId, eventId }: { orgId: string; eventId: string }) {
  const api = useApiClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  // Under the key of the events, so that it is read again after each change to the schedule
  const { data } = useQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'checklist'],
    queryFn: ({ signal }) => api.request(`${path}/checklist`, { schema: ChecklistSchema, signal }),
    ...FROM_OTHERS,
  });
  // Only a help: without it, everything on the page still works
  if (!data) return null;
  const done = data.items.filter(({ isDone }) => isDone).length;
  if (done === data.items.length) return null;
  return (
    <details className="rounded-lg border p-4" open={done < 6}>
      <summary className="cursor-pointer font-medium">
        What is left to do{' '}
        <span className="font-normal text-muted-foreground">
          {done} of {data.items.length} done
        </span>
      </summary>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {data.items.map(({ check, isDone, left }) => {
          const { text, to } = STEPS[check];
          const Icon = isDone ? CircleCheckIcon : CircleIcon;
          return (
            <li key={check} className="flex items-start gap-2">
              <Icon
                aria-hidden
                className={`mt-0.5 size-5 shrink-0 ${isDone ? 'text-primary' : 'text-muted-foreground'}`}
              />
              <span>
                {isDone && <span className="sr-only">Done: </span>}
                {to && !isDone ? (
                  <Link to={`/app${path}${to}`} className="underline">
                    {text(left)}
                  </Link>
                ) : (
                  <span className={isDone ? 'text-muted-foreground' : ''}>{text(left)}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
