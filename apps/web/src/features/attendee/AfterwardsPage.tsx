import {
  can,
  FeedbackNumbersSchema,
  FeedbackPageSchema,
  MadeCertificatesSchema,
  type FeedbackNumbers,
} from '@elswarm/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';

type Ids = { orgId: string; eventId: string };
function useAfterwards({ orgId, eventId }: Ids) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  const queryKey = ['orgs', orgId, 'afterwards', eventId];
  return {
    numbers: useQuery({
      queryKey: [...queryKey, 'numbers'],
      queryFn: ({ signal }) =>
        api.request(`${path}/feedback-numbers`, { schema: FeedbackNumbersSchema, signal }),
      ...FROM_OTHERS,
    }),
    feedback: useInfiniteQuery({
      queryKey: [...queryKey, 'feedback'],
      queryFn: ({ pageParam, signal }) => {
        const query = new URLSearchParams({ limit: '30', ...(pageParam && { cursor: pageParam }) });
        return api.request(`${path}/feedback?${query.toString()}`, {
          schema: FeedbackPageSchema,
          signal,
        });
      },
      initialPageParam: null as string | null,
      getNextPageParam: ({ nextCursor }) => nextCursor,
      ...FROM_OTHERS,
    }),
    make: useMutation({
      mutationFn: (text: string) =>
        api.request(`${path}/certificates`, {
          method: 'POST',
          body: { text },
          schema: MadeCertificatesSchema,
        }),
      onSettled: () => cache.invalidateQueries({ queryKey }),
    }),
  };
}

function Stars({ numbers }: { numbers: FeedbackNumbers }) {
  const { answers, byStars, average } = numbers;
  if (average === null)
    return <p>Nobody has answered yet. People can from the first minute of the event on.</p>;
  return (
    <div className="flex flex-wrap items-center gap-8">
      <p>
        <span className="display block text-5xl">{average.toFixed(1)}</span>
        <span className="text-sm text-muted-foreground">
          out of 5, from {answers === 1 ? '1 answer' : `${answers} answers`}
        </span>
      </p>
      <ul aria-label="Answers by stars" className="min-w-60 flex-1 space-y-1 text-sm">
        {[5, 4, 3, 2, 1].map((stars) => {
          const count = byStars[stars - 1] ?? 0;
          return (
            <li key={stars} className="flex items-center gap-2">
              <span className="w-14">{stars === 1 ? '1 star' : `${stars} stars`}</span>
              <span aria-hidden="true" className="h-2 flex-1 rounded-full bg-muted">
                <span
                  className="block h-2 rounded-full bg-primary"
                  style={{ width: `${(count / answers) * 100}%` }}
                />
              </span>
              <span className="w-8 text-right tabular-nums">{count}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Sections({ ids }: { ids: Ids }) {
  const { numbers, feedback, make } = useAfterwards(ids);
  const [text, setText] = useState('took part in');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    make.mutate(text);
  };
  return (
    <>
      <section aria-labelledby="stars" className="space-y-4">
        <h2 id="stars" className="display text-xl">
          What people say
        </h2>
        <QueryState query={numbers}>{(data) => <Stars numbers={data} />}</QueryState>
        <QueryState query={feedback}>
          {({ pages }) => {
            const said = pages.flatMap(({ data }) => data).filter(({ comment }) => comment);
            return (
              said.length > 0 && (
                <>
                  <ul aria-label="Comments" className="divide-y rounded-lg border">
                    {said.map(({ id, stars, comment }) => (
                      <li key={id} className="space-y-1 p-4">
                        <p className="whitespace-pre-line wrap-anywhere">{comment}</p>
                        <p className="text-sm text-muted-foreground">
                          {stars === 1 ? '1 star' : `${stars} stars`}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {feedback.hasNextPage && (
                    <Button variant="outline" onClick={() => void feedback.fetchNextPage()}>
                      Show older ones
                    </Button>
                  )}
                </>
              )
            );
          }}
        </QueryState>
      </section>
      <section aria-labelledby="certificates" className="space-y-4">
        <div>
          <h2 id="certificates" className="display text-xl">
            Certificates
          </h2>
          <p className="text-muted-foreground">
            For everybody who was checked in. Each has a code, and anybody can look up whether it is
            real. People find it on the page of their ticket.
          </p>
        </div>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <TextField
            label="“This says that Asha …”"
            className="min-w-60 flex-1"
            value={text}
            maxLength={200}
            onChange={({ target }) => setText(target.value)}
          />
          <Button type="submit" disabled={!text.trim() || make.isPending}>
            Make certificates
          </Button>
        </form>
        {make.error && (
          <p role="alert" className="text-destructive">
            {make.error.message}
          </p>
        )}
        {make.data ? (
          <p role="status">
            {make.data.made} made now, {make.data.total} in all.
            {make.data.absent > 0 &&
              ` ${make.data.absent} with a ticket did not come in, so they get none.`}
          </p>
        ) : (
          numbers.data &&
          numbers.data.certificates > 0 && (
            <p>
              {numbers.data.certificates} were made. You can do it again for people who came later.
            </p>
          )
        )}
      </section>
    </>
  );
}

/** What is left to do when the event is over. */
export function AfterwardsPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ role }) => (
        <div className="space-y-10">
          <h1 className="display text-3xl">Afterwards</h1>
          {can(role, 'event:edit') ? (
            <Sections ids={{ orgId, eventId }} />
          ) : (
            <p>Only people who plan events can see this.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
