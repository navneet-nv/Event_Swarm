import {
  can,
  RunSchema,
  TalkNumbersSchema,
  TalkPageSchema,
  VISITOR_RUN_DAYS,
  type Run,
  type Talk,
  type TalkNumbers,
} from '@elswarm/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { MessageCircleIcon, MicIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { z } from 'zod';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { useApiClient } from '@/lib/api-client-context';

type Ids = { orgId: string; eventId: string };
const keyOf = ({ orgId, eventId }: Ids) => ['orgs', orgId, 'talks', eventId];
const pathOf = ({ orgId, eventId }: Ids) => `/orgs/${orgId}/events/${eventId}`;
const TalkDetailSchema = z.strictObject({ data: z.array(RunSchema) });

function useTalks(ids: Ids) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: [...keyOf(ids), 'list'],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '25', ...(pageParam && { cursor: pageParam }) });
      return api.request(`${pathOf(ids)}/talks?${query.toString()}`, {
        schema: TalkPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  });
}
function useTalk(ids: Ids, id: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: [...keyOf(ids), id],
    queryFn: async ({ signal }) =>
      (await api.request(`${pathOf(ids)}/talks/${id}`, { schema: TalkDetailSchema, signal })).data,
  });
}
function useNumbers(ids: Ids) {
  const api = useApiClient();
  return useQuery({
    queryKey: [...keyOf(ids), 'numbers'],
    queryFn: ({ signal }) =>
      api.request(`${pathOf(ids)}/talk-numbers`, { schema: TalkNumbersSchema, signal }),
  });
}

const seconds = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);

function Numbers({ numbers }: { numbers: TalkNumbers }) {
  const { talks, questions, spoken, unanswered, failed, typicalFirstMs, slowFirstMs } = numbers;
  const share = (count: number) => `${Math.round((count / questions) * 100)}%`;
  const list: [name: string, value: string, more: string][] = [
    ['Questions', String(questions), `in ${talks} ${talks === 1 ? 'talk' : 'talks'}`],
    ['By itself', share(questions - unanswered - failed), `${unanswered} passed on to you`],
    ['Spoken', share(spoken), 'in the browser or on the phone'],
    ['First word after', seconds(typicalFirstMs), `19 out of 20 within ${seconds(slowFirstMs)}`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {list.map(([name, value, more]) => (
        <div key={name} className="flex flex-col rounded-lg border p-4">
          <dt className="text-sm text-muted-foreground">{name}</dt>
          <dd className="display text-3xl">{value}</dd>
          <dd className="text-sm text-muted-foreground">{more}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One question with everything that the helpline did for it. */
function Turn({ run }: { run: Run }) {
  const { text, events, firstMs } = run;
  const answer = events.find((event) => event.type === 'answer')?.text;
  const end = events.find((event) => event.type === 'finished');
  const sources = events.flatMap((event) => (event.type === 'sources' ? event.titles : []));
  const steps = events.flatMap((event) => (event.type === 'tool.started' ? [event.label] : []));
  const facts = [
    ...(steps.length > 0 ? [steps.join(', then ')] : []),
    ...(sources.length > 0 ? [`From: ${sources.join(', ')}`] : []),
    ...(firstMs !== null ? [`First word after ${seconds(firstMs)}`] : []),
  ];
  return (
    <li className="space-y-2">
      <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 wrap-anywhere">
        <span className="sr-only">Visitor: </span>
        {text}
      </p>
      {answer && (
        <p className="w-fit max-w-[85%] rounded-lg border px-3 py-2 wrap-anywhere whitespace-pre-wrap">
          <span className="sr-only">Helpline: </span>
          {answer}
        </p>
      )}
      {end?.problem && <p className="text-destructive">{end.problem}</p>}
      {facts.length > 0 && <p className="text-xs text-muted-foreground">{facts.join('. ')}</p>}
    </li>
  );
}

function TalkView({ ids, talk }: { ids: Ids; talk: Talk }) {
  const turns = useTalk(ids, talk.id);
  return (
    <QueryState query={turns}>
      {(runs) => (
        <ol aria-label={`Talk: ${talk.firstQuestion}`} className="space-y-5 text-sm">
          {runs.map((run) => (
            <Turn key={run.id} run={run} />
          ))}
        </ol>
      )}
    </QueryState>
  );
}

function TalkRow({ ids, talk }: { ids: Ids; talk: Talk }) {
  const [isOpen, setOpen] = useState(false);
  const { channel, firstQuestion, questions, unanswered, startedAt } = talk;
  const Icon = channel === 'voice' ? MicIcon : MessageCircleIcon;
  return (
    <li className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Icon aria-label={channel === 'voice' ? 'Spoken' : 'Written'} className="size-4 shrink-0" />
        <span className="min-w-52 flex-1">
          <span className="block font-medium wrap-anywhere">{firstQuestion}</span>
          <span className="block text-sm text-muted-foreground">
            {new Date(startedAt).toLocaleString()} ·{' '}
            {questions === 1 ? '1 question' : `${questions} questions`}
          </span>
        </span>
        {unanswered > 0 && <Badge variant="secondary">{unanswered} not answered</Badge>}
        <Button
          size="sm"
          variant="outline"
          aria-expanded={isOpen}
          aria-label={`${isOpen ? 'Close' : 'Read'}: ${firstQuestion}`}
          onClick={() => setOpen(!isOpen)}
        >
          {isOpen ? 'Close' : 'Read'}
        </Button>
      </div>
      {isOpen && <TalkView ids={ids} talk={talk} />}
    </li>
  );
}

function Talks({ ids }: { ids: Ids }) {
  const numbers = useNumbers(ids);
  const talks = useTalks(ids);
  return (
    <>
      <QueryState query={numbers}>
        {(data) => data.questions > 0 && <Numbers numbers={data} />}
      </QueryState>
      <QueryState query={talks}>
        {({ pages }) => {
          const list = pages.flatMap(({ data }) => data);
          if (list.length === 0) return <p>Nobody has asked anything yet.</p>;
          return (
            <>
              <ul aria-label="Talks" className="divide-y rounded-lg border">
                {list.map((talk) => (
                  <TalkRow key={talk.id} ids={ids} talk={talk} />
                ))}
              </ul>
              {talks.hasNextPage && (
                <Button variant="outline" onClick={() => void talks.fetchNextPage()}>
                  Show older ones
                </Button>
              )}
            </>
          );
        }}
      </QueryState>
    </>
  );
}

/** What visitors have asked the helpline, and how it did. */
export function TalksPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  return (
    <QueryState query={schedule}>
      {() => (
        <div className="space-y-8">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}/helpline`}
              className="text-sm text-muted-foreground underline"
            >
              Helpline
            </Link>
            <h1 className="display text-3xl">What visitors ask</h1>
            <p className="text-muted-foreground">
              Every talk of the last {VISITOR_RUN_DAYS} days, with what the helpline did for each
              answer. We do not know who somebody was, and older talks delete themselves.
            </p>
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <Talks ids={{ orgId, eventId }} />
              ) : (
                <p>Only people who plan events can read this.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
