import { PublicEventSchema, type PublicEvent, type PublicSession } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { formatDay, formatTime } from '@/features/events/format';
import { useApiClient } from '@/lib/api-client-context';
import { PublicHelpline } from './PublicHelpline';
import { PublicResults } from './PublicResults';
import { PublicRegistration } from './PublicRegistration';
import { PublicRoot } from './PublicRoot';

function usePublicEvent(slug: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['public', slug],
    queryFn: ({ signal }) =>
      api.request(`/public/events/${slug}`, { schema: PublicEventSchema, signal }),
    // Somebody who looks where to go next should not see the plan of an hour ago
    refetchInterval: 60_000,
  });
}

/** For search engines: https://schema.org/Event */
const searchData = ({ name, about, startsAt, endsAt }: PublicEvent) =>
  JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Event',
    name,
    startDate: startsAt,
    endDate: endsAt,
    ...(about && { description: about.slice(0, 500) }),
  })
    // So that no text can end the element it is in
    .replaceAll('<', '\\u003c');

const PARTS: Record<PublicSession['people'][number]['part'], string> = {
  speaker: '',
  host: ' (host)',
  judge: ' (judge)',
  mentor: ' (mentor)',
};

function Session({ session, timezone }: { session: PublicSession; timezone: string }) {
  const { title, startsAt, endsAt, room, people, audience, isCancelled } = session;
  return (
    <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 p-4">
      <span className="w-28 tabular-nums">
        {formatTime(startsAt, timezone)}–{formatTime(endsAt, timezone)}
      </span>
      <span className="min-w-52 flex-1">
        <span className={isCancelled ? 'font-medium line-through' : 'font-medium'}>{title}</span>
        {people.length > 0 && (
          <span className="block text-sm">
            {people.map(({ name, part }) => `${name}${PARTS[part]}`).join(', ')}
          </span>
        )}
        <span className="block text-sm text-muted-foreground">
          {room ?? 'The room is not known yet'}
          {audience && ` · for ${audience}`}
        </span>
      </span>
      {isCancelled && <Badge variant="secondary">cancelled</Badge>}
    </li>
  );
}

function EventView({ event }: { event: PublicEvent }) {
  const { name, about, timezone, startsAt, endsAt, sessions } = event;
  const days = Map.groupBy(sessions, (session) => formatDay(session.startsAt, timezone));
  const [first, last] = [formatDay(startsAt, timezone), formatDay(endsAt, timezone)];
  return (
    <div className="space-y-10">
      <title>{name}</title>
      {about && <meta name="description" content={about.slice(0, 200)} />}
      <script type="application/ld+json">{searchData(event)}</script>
      <header className="space-y-2">
        <h1 className="display text-4xl md:text-5xl">{name}</h1>
        <p className="text-lg text-muted-foreground">
          {first === last ? first : `${first} to ${last}`}
        </p>
      </header>
      {about && <p className="max-w-prose whitespace-pre-line">{about}</p>}
      <PublicResults slug={event.slug} />
      <PublicRegistration slug={event.slug} />
      {event.helpline && <PublicHelpline slug={event.slug} helpline={event.helpline} />}
      <section aria-labelledby="schedule" className="space-y-6">
        <div>
          <h2 id="schedule" className="display text-2xl">
            Schedule
          </h2>
          <p className="text-sm text-muted-foreground">
            All times are those at the event ({timezone.replaceAll('_', ' ')}).
          </p>
        </div>
        {sessions.length === 0 && <p>The schedule is not public yet.</p>}
        {[...days].map(([day, list]) => (
          <section key={day} aria-label={day} className="space-y-2">
            <h3 className="font-medium">{day}</h3>
            <ul className="divide-y rounded-lg border">
              {list.map((session) => (
                <Session key={session.id} session={session} timezone={timezone} />
              ))}
            </ul>
          </section>
        ))}
      </section>
    </div>
  );
}

function Page({ slug }: { slug: string }) {
  const event = usePublicEvent(slug);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 md:px-6">
      <QueryState query={event}>{(data) => <EventView event={data} />}</QueryState>
    </main>
  );
}

export function PublicEventPage() {
  const { slug = '' } = useParams();
  return (
    <PublicRoot key={slug} slug={slug}>
      <Page slug={slug} />
    </PublicRoot>
  );
}
