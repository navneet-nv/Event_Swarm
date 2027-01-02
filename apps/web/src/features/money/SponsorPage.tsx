import { formatPaise, SponsorPageSchema } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { formatDay } from '@/features/events/format';
import { PublicRoot } from '@/features/public/PublicRoot';
import { useApiClient } from '@/lib/api-client-context';

function Content() {
  const api = useApiClient();
  const page = useQuery({
    queryKey: ['sponsor'],
    queryFn: ({ signal }) => api.request('/public/sponsor', { schema: SponsorPageSchema, signal }),
    // The addresses of the photos are good for five minutes
    refetchInterval: 4 * 60_000,
  });
  return (
    <QueryState query={page}>
      {({ event, slug, organization, name, amountPaise, isPaid, promises }) => (
        <div className="space-y-8">
          <title>{`${name} at ${event}`}</title>
          <meta name="robots" content="noindex" />
          <header className="space-y-1">
            <p className="text-muted-foreground">
              {organization} thanks {name}
            </p>
            <h1 className="display text-3xl">{event}</h1>
          </header>
          {amountPaise > 0 && (
            <p>
              Your support: <strong>{formatPaise(amountPaise)}</strong>{' '}
              <Badge variant={isPaid ? 'default' : 'secondary'}>
                {isPaid ? 'Received, thank you' : 'Not received yet'}
              </Badge>
            </p>
          )}
          <section aria-labelledby="promises" className="space-y-3">
            <h2 id="promises" className="display text-xl">
              What we have promised you
            </h2>
            {promises.length === 0 && <p>Nothing is written down yet.</p>}
            <ul className="divide-y rounded-lg border empty:hidden">
              {promises.map(({ text, dueOn, isDone, proof }, at) => (
                <li key={at} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-anywhere">{text}</span>
                    {dueOn && (
                      <span className="text-sm text-muted-foreground">
                        Until {formatDay(`${dueOn}T12:00:00Z`, 'UTC')}
                      </span>
                    )}
                    {proof && (
                      <a href={api.address(proof)} className="block text-sm underline">
                        Download the photo
                      </a>
                    )}
                  </span>
                  <Badge variant={isDone ? 'default' : 'secondary'}>
                    {isDone ? '✓ Done' : 'Open'}
                  </Badge>
                </li>
              ))}
            </ul>
          </section>
          {slug && (
            <p>
              <a href={`/e/${slug}`} className="underline">
                The page of the event
              </a>
            </p>
          )}
        </div>
      )}
    </QueryState>
  );
}

/** One sponsor, without an account. The key is behind the #, so it never reaches a server log. */
export function SponsorPage() {
  const key = useLocation().hash.slice(1);
  return (
    <PublicRoot key={key} sponsor={key}>
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Content />
      </main>
    </PublicRoot>
  );
}
