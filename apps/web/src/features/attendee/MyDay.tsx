import { MyDaySchema, type MyDay as Day, type PublicSession } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { CopyField } from '@/components/CopyField';
import { TextArea } from '@/components/TextArea';
import { Button } from '@/components/ui/button';
import { formatDay, formatTime } from '@/features/events/format';
import { useApiClient } from '@/lib/api-client-context';

function useMyDay(code: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const queryKey = ['public', 'ticket', code, 'day'];
  const path = `/public/tickets/${code}`;
  const post = (to: string, body: object) =>
    api.request(`${path}${to}`, { method: 'POST', body, schema: z.undefined() });
  return {
    day: useQuery({
      queryKey,
      queryFn: ({ signal }) => api.request(`${path}/day`, { schema: MyDaySchema, signal }),
      // Somebody looks where to go next, and the plan may have changed a minute ago
      refetchInterval: 60_000,
    }),
    choose: useMutation({
      mutationKey: [...queryKey, 'saved'],
      // One after the other, so that the last click is also the last that arrives
      scope: { id: `saved ${code}` },
      mutationFn: (sessionIds: string[]) => post('/saved', { sessionIds }),
      onError: (error) => toast.error(error.message),
      onSettled: () => cache.invalidateQueries({ queryKey }),
    }),
    rate: useMutation({
      mutationFn: (body: { stars: number; comment: string }) => post('/feedback', body),
      onSuccess: () => toast.success('Thank you!'),
      onError: (error) => toast.error(error.message),
      onSettled: () => cache.invalidateQueries({ queryKey }),
    }),
  };
}
type Actions = ReturnType<typeof useMyDay>;

/** Which of the chosen sessions are at the same time as this one. */
const clashesOf = (session: PublicSession, chosen: PublicSession[]) =>
  chosen.filter(
    (other) =>
      other.id !== session.id && other.startsAt < session.endsAt && session.startsAt < other.endsAt,
  );

type ScheduleProps = { day: Day; timezone: string; choose: Actions['choose'] };
function MySchedule({ day, timezone, choose }: ScheduleProps) {
  const { sessions, calendar } = day;
  const [isOpen, setOpen] = useState(false);
  // What was clicked counts at once. Afterwards it is what the server has kept.
  const [clicked, setClicked] = useState<string[] | null>(null);
  const saved = clicked ?? day.saved;
  const last = useRef<string[] | null>(null);
  const chosen = sessions.filter(({ id }) => saved.includes(id));
  const shown = isOpen || chosen.length === 0 ? sessions : chosen;
  const days = Map.groupBy(shown, ({ startsAt }) => formatDay(startsAt, timezone));
  const toggle = (id: string) => {
    const next = saved.includes(id) ? saved.filter((one) => one !== id) : [...saved, id];
    setClicked(next);
    last.current = next;
    void choose
      .mutateAsync(next)
      .catch(() => undefined) // onError has said it already
      .finally(() => last.current === next && setClicked(null));
  };
  return (
    <section aria-labelledby="my-schedule" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="my-schedule" className="display text-2xl">
          My schedule
        </h2>
        {chosen.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setOpen(!isOpen)}>
            {isOpen ? 'Only mine' : 'Choose more'}
          </Button>
        )}
      </div>
      {chosen.length === 0 && <p>Choose what you want to see. It stays on this page.</p>}
      {[...days].map(([name, list]) => (
        <section key={name} aria-label={name} className="space-y-2">
          <h3 className="font-medium">{name}</h3>
          <ul className="divide-y rounded-lg border">
            {list.map((session) => {
              const { id, title, startsAt, endsAt, room, isCancelled } = session;
              const isSaved = saved.includes(id);
              const clashes = isSaved ? clashesOf(session, chosen) : [];
              return (
                <li key={id} className="flex items-start gap-3 p-3">
                  <input
                    id={`my-${id}`}
                    type="checkbox"
                    checked={isSaved}
                    onChange={() => toggle(id)}
                    {...(clashes.length > 0 && { 'aria-describedby': `clash-${id}` })}
                    className="mt-1 size-4 shrink-0 accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`my-${id}`}>
                      <span className={isCancelled ? 'font-medium line-through' : 'font-medium'}>
                        {title}
                      </span>
                      <span className="block text-sm text-muted-foreground">
                        {formatTime(startsAt, timezone)}–{formatTime(endsAt, timezone)} ·{' '}
                        {room ?? 'The room is not known yet'}
                        {isCancelled && ' · cancelled'}
                      </span>
                    </label>
                    {clashes.length > 0 && (
                      <p id={`clash-${id}`} className="text-sm text-destructive">
                        At the same time as {clashes.map((one) => `“${one.title}”`).join(', ')}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer">Put it into my calendar</summary>
        <div className="mt-3 space-y-3 text-sm">
          <p>
            Add this address in your calendar app under “Subscribe” or “From URL”. When a session
            moves, it moves there as well. Whoever has the address has your ticket, so keep it to
            yourself.
          </p>
          <CopyField label="Address of my calendar" value={calendar} />
        </div>
      </details>
    </section>
  );
}

function RateIt({ day, rate }: { day: Day; rate: Actions['rate'] }) {
  const [stars, setStars] = useState(day.feedback?.stars ?? 0);
  const [comment, setComment] = useState(day.feedback?.comment ?? '');
  const isSame = day.feedback?.stars === stars && day.feedback.comment === comment;
  return (
    <section aria-labelledby="feedback" className="space-y-3">
      <h2 id="feedback" className="display text-2xl">
        How is it?
      </h2>
      <fieldset>
        <legend className="sr-only">Stars</legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((value) => (
            <label
              key={value}
              className={`grid size-11 cursor-pointer place-items-center rounded-md text-3xl has-focus-visible:ring-2 has-focus-visible:ring-ring ${value <= stars ? 'text-primary' : 'text-muted-foreground'}`}
            >
              <input
                type="radio"
                name="stars"
                className="sr-only"
                aria-label={value === 1 ? '1 star' : `${value} stars`}
                checked={stars === value}
                onChange={() => setStars(value)}
              />
              <span aria-hidden="true">{value <= stars ? '★' : '☆'}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <TextArea
        label="What should be better next time? (optional)"
        hint="The organisers read it without your name."
        value={comment}
        maxLength={2000}
        rows={3}
        onChange={({ target }) => setComment(target.value)}
      />
      <Button
        variant="outline"
        disabled={stars === 0 || isSame || rate.isPending}
        onClick={() => rate.mutate({ stars, comment })}
      >
        {day.feedback ? 'Change my answer' : 'Send'}
      </Button>
    </section>
  );
}

/** Everything that somebody with a ticket has besides the ticket. */
export function MyDay({ code, timezone }: { code: string; timezone: string }) {
  const { day, choose, rate } = useMyDay(code);
  if (!day.data) {
    return (
      day.error && (
        <p role="alert" className="text-destructive">
          Your schedule could not be loaded. {day.error.message}
        </p>
      )
    );
  }
  const { sessions, canGiveFeedback, certificate } = day.data;
  return (
    <div className="space-y-10">
      {certificate && (
        <p className="rounded-lg bg-accent p-4 text-accent-foreground">
          There is a certificate for you.{' '}
          <Link to={`/certificate/${certificate}`} className="font-medium underline">
            Open it
          </Link>
        </p>
      )}
      {sessions.length > 0 && <MySchedule day={day.data} timezone={timezone} choose={choose} />}
      {canGiveFeedback && (
        <RateIt key={JSON.stringify(day.data.feedback)} day={day.data} rate={rate} />
      )}
    </div>
  );
}
