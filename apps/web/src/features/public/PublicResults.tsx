import { PublicResultsSchema } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '@/lib/api-client-context';

/** The results of the contest, once the organisers have made them public. */
export function PublicResults({ slug }: { slug: string }) {
  const api = useApiClient();
  const results = useQuery({
    queryKey: ['public', slug, 'results'],
    queryFn: ({ signal }) =>
      api.request(`/public/events/${slug}/results`, { schema: PublicResultsSchema, signal }),
  });
  const list = results.data?.results ?? [];
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="results" className="space-y-4">
      <h2 id="results" className="display text-2xl">
        Results
      </h2>
      <ol className="divide-y rounded-lg border">
        {list.map(({ place, team, title, points }) => (
          <li key={team} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 p-4">
            <span className="display w-8 text-xl">{place}</span>
            <span className="min-w-52 flex-1">
              <span className="block font-medium">{title}</span>
              <span className="block text-sm text-muted-foreground">{team}</span>
            </span>
            <span className="tabular-nums">{points.toFixed(1)} points</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
