import {
  can,
  CheckInsSchema,
  IssueListSchema,
  IssueSchema,
  LiveSchema,
  type CreateIssue,
  type Issue,
  type Live,
  type LiveSession,
  type Problem,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Check } from '@/components/Check';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { formatTime } from '@/features/events/format';
import { useOrganization } from '@/features/organizations/api';
import { useApiClient } from '@/lib/api-client-context';

const LOOK_MS = 10_000;
type Ids = { orgId: string; eventId: string };
const showError = { onError: (error: Error) => toast.error(error.message) };

function useLive({ orgId, eventId }: Ids, mayPlan: boolean) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  const queryKey = ['orgs', orgId, 'live', eventId];
  const onSettled = () => cache.invalidateQueries({ queryKey });
  return {
    live: useQuery({
      queryKey: [...queryKey, 'now'],
      queryFn: ({ signal }) => api.request(`${path}/live`, { schema: LiveSchema, signal }),
      refetchInterval: LOOK_MS,
      enabled: mayPlan,
    }),
    here: useQuery({
      queryKey: [...queryKey, 'here'],
      queryFn: ({ signal }) => api.request(`${path}/check-ins`, { schema: CheckInsSchema, signal }),
      refetchInterval: LOOK_MS,
    }),
    issues: useQuery({
      queryKey: [...queryKey, 'issues'],
      queryFn: async ({ signal }) =>
        (await api.request(`${path}/issues`, { schema: IssueListSchema, signal })).data,
      refetchInterval: LOOK_MS,
    }),
    report: useMutation({
      mutationFn: (body: CreateIssue) =>
        api.request(`${path}/issues`, {
          method: 'POST',
          body,
          schema: IssueSchema,
          idempotencyKey: crypto.randomUUID(),
        }),
      onSettled,
    }),
    setDone: useMutation({
      mutationFn: ({ id, isDone }: { id: string; isDone: boolean }) =>
        api.request(`/orgs/${orgId}/issues/${id}`, {
          method: 'PATCH',
          body: { isDone },
          schema: IssueSchema,
        }),
      onSettled,
    }),
    see: useMutation({
      mutationFn: (key: string) =>
        api.request(`${path}/live/seen`, { method: 'POST', body: { key }, schema: z.undefined() }),
      onSettled,
    }),
  };
}
type Actions = ReturnType<typeof useLive>;

function Sessions({
  title,
  list,
  timezone,
}: {
  title: string;
  list: LiveSession[];
  timezone: string;
}) {
  return (
    <section aria-label={title} className="space-y-3 rounded-2xl border p-5">
      <h2 className="text-muted-foreground">{title}</h2>
      {list.length === 0 && <p className="text-xl">Nothing</p>}
      <ul className="space-y-4">
        {list.map(({ id, title: name, startsAt, endsAt, room, people }) => (
          <li key={id}>
            <p className="display text-2xl wrap-anywhere">{name}</p>
            <p className="text-lg">
              {formatTime(startsAt, timezone)}–{formatTime(endsAt, timezone)} · {room ?? 'no room'}
            </p>
            {people.length > 0 && <p className="text-muted-foreground">{people.join(', ')}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const URGENCY_TEXT = { now: 'Now', soon: 'Soon', note: 'To know' };
function ProblemRow({ ids, problem, actions }: { ids: Ids; problem: Problem; actions: Actions }) {
  const { key, urgency, text, ask, page, seenBy } = problem;
  const base = `/app/orgs/${ids.orgId}`;
  const place =
    page === 'proposals' ? `${base}/proposals` : `${base}/events/${ids.eventId}/${page}`;
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <Badge variant={urgency === 'now' ? 'destructive' : 'secondary'}>
        {URGENCY_TEXT[urgency]}
      </Badge>
      <span className="min-w-60 flex-1">
        <span className="block">{text}</span>
        {seenBy && (
          <span className="block text-sm text-muted-foreground">{seenBy} looks after it.</span>
        )}
      </span>
      <span className="flex flex-wrap gap-2">
        {ask && (
          <Button asChild size="sm">
            <Link to={`${base}/events/${ids.eventId}/assistant?ask=${encodeURIComponent(ask)}`}>
              Ask the assistant
            </Link>
          </Button>
        )}
        {page !== 'live' && (
          <Button asChild size="sm" variant="outline">
            <Link to={place} aria-label={`Open: ${text}`}>
              Open
            </Link>
          </Button>
        )}
        {!seenBy && (
          <Button
            size="sm"
            variant="outline"
            aria-label={`I look after it: ${text}`}
            disabled={actions.see.isPending}
            onClick={() => actions.see.mutate(key, showError)}
          >
            I look after it
          </Button>
        )}
      </span>
    </li>
  );
}

function Board({
  ids,
  live,
  actions,
  timezone,
}: {
  ids: Ids;
  live: Live;
  actions: Actions;
  timezone: string;
}) {
  const { at, now, next, problems } = live;
  const { data: here } = actions.here;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="display text-6xl tabular-nums">{formatTime(at, timezone)}</p>
        {here && here.expected > 0 && (
          <p className="display text-3xl">
            {here.here} of {here.expected} are here
          </p>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Sessions title="Now" list={now} timezone={timezone} />
        <Sessions title="In the next two hours" list={next} timezone={timezone} />
      </div>
      <section aria-labelledby="problems" className="space-y-3">
        <h2 id="problems" className="display text-xl">
          What needs somebody
        </h2>
        {problems.length === 0 ? (
          <p>Nothing that we can see. We look from one day before the event until its end.</p>
        ) : (
          <ul aria-label="Problems" className="divide-y rounded-2xl border">
            {problems.map((problem) => (
              <ProblemRow key={problem.key} ids={ids} problem={problem} actions={actions} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ReportForm({ report }: { report: Actions['report'] }) {
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [isUrgent, setUrgent] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    report.mutate(
      { title, place, isUrgent },
      {
        ...showError,
        onSuccess: () => {
          setTitle('');
          setPlace('');
          setUrgent(false);
          toast.success('Reported. Everybody who plans the event sees it.');
        },
      },
    );
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <TextField
          label="What is wrong?"
          value={title}
          maxLength={200}
          onChange={({ target }) => setTitle(target.value)}
        />
        <TextField
          label="Where? (optional)"
          value={place}
          maxLength={100}
          onChange={({ target }) => setPlace(target.value)}
        />
      </div>
      <Check label="Somebody has to come at once" checked={isUrgent} onChange={setUrgent} />
      <p className="text-sm text-muted-foreground">
        If somebody is in danger, call 112 first. This only tells the team.
      </p>
      <Button type="submit" disabled={!title.trim() || report.isPending}>
        Report
      </Button>
    </form>
  );
}

function IssueRow({ issue, setDone }: { issue: Issue; setDone: Actions['setDone'] }) {
  const { id, title, place, isUrgent, by, at, doneBy } = issue;
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      {isUrgent && !doneBy && <Badge variant="destructive">At once</Badge>}
      <span className="min-w-52 flex-1">
        <span className={doneBy ? 'block line-through' : 'block font-medium'}>
          {title}
          {place && ` · ${place}`}
        </span>
        <span className="block text-sm text-muted-foreground">
          {by}, {new Date(at).toLocaleTimeString()}
          {doneBy && `. Done by ${doneBy}`}
        </span>
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label={`${doneBy ? 'Not done' : 'Done'}: ${title}`}
        disabled={setDone.isPending}
        onClick={() => setDone.mutate({ id, isDone: !doneBy }, showError)}
      >
        {doneBy ? 'Not done' : 'Done'}
      </Button>
    </li>
  );
}

function Day({ ids, timezone, mayPlan }: { ids: Ids; timezone: string; mayPlan: boolean }) {
  const actions = useLive(ids, mayPlan);
  return (
    <div className="space-y-10">
      {mayPlan && (
        <QueryState query={actions.live}>
          {(live) => <Board ids={ids} live={live} actions={actions} timezone={timezone} />}
        </QueryState>
      )}
      <section aria-labelledby="issues" className="space-y-4">
        <h2 id="issues" className="display text-xl">
          Report a problem
        </h2>
        <ReportForm report={actions.report} />
        <QueryState query={actions.issues}>
          {(list) =>
            list.length > 0 && (
              <ul aria-label="Reported" className="divide-y rounded-2xl border">
                {list.map((issue) => (
                  <IssueRow key={issue.id} issue={issue} setDone={actions.setDone} />
                ))}
              </ul>
            )
          }
        </QueryState>
      </section>
    </div>
  );
}

/** The day of the event on one screen. It looks again every few seconds by itself. */
export function LivePage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-6">
          <h1 className="display text-3xl">Live</h1>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'people:check-in') ? (
                <Day
                  ids={{ orgId, eventId }}
                  timezone={event.timezone}
                  mayPlan={can(role, 'event:edit')}
                />
              ) : (
                <p>Only people who help at the event can see this.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
