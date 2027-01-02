import { TicketSchema, type Ticket } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QrCode } from '@/components/QrCode';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { MyData } from '@/features/attendee/MyData';
import { MyDay } from '@/features/attendee/MyDay';
import { MyTeam } from '@/features/contest/MyTeam';
import { formatDay, formatTime } from '@/features/events/format';
import { useApiClient } from '@/lib/api-client-context';
import { Pay } from './Pay';
import { PublicRoot } from './PublicRoot';

function useTicket(code: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const queryKey = ['public', 'ticket', code];
  const path = `/public/tickets/${code}`;
  const ticket = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.request(path, { schema: TicketSchema, signal }),
  });
  const act = useMutation({
    mutationFn: (what: 'confirm' | 'cancel') =>
      api.request(`${path}/${what}`, { method: 'POST', schema: TicketSchema }),
    onSuccess: (changed) => cache.setQueryData(queryKey, changed),
    // It may have another state by now, such as expired
    onError: () => cache.invalidateQueries({ queryKey }),
  });
  return { ticket, act };
}
type Act = ReturnType<typeof useTicket>['act'];

function Confirmed({ ticket, act }: { ticket: Ticket; act: Act }) {
  const { name, ticketType, checkedInAt, code, event } = ticket;
  return (
    <>
      <div className="flex flex-col items-center gap-3 rounded-xl border p-6 text-center">
        <QrCode
          text={`${window.location.origin}/ticket/${code}`}
          label={`The code of the ticket for ${name}`}
        />
        <p className="display text-2xl">{name}</p>
        <p className="text-muted-foreground">{ticketType}</p>
        {checkedInAt && (
          <p role="status">
            Used on {formatDay(checkedInAt, event.timezone)} at{' '}
            {formatTime(checkedInAt, event.timezone)}
          </p>
        )}
      </div>
      {!checkedInAt && (
        <>
          <p>
            Show this code at the door. Keep the address of this page: it is your ticket, and
            whoever has it can use it. A picture of the code works without internet.
          </p>
          <ConfirmButton
            variant="outline"
            question="Give your ticket back?"
            consequence="Somebody else gets your place. You cannot take it back."
            action="Give it back"
            onConfirm={() => act.mutate('cancel')}
          >
            I cannot come
          </ConfirmButton>
        </>
      )}
    </>
  );
}

function Content({ ticket, act }: { ticket: Ticket; act: Act }) {
  const { status, heldUntil, event } = ticket;
  switch (status) {
    case 'confirmed':
      return <Confirmed ticket={ticket} act={act} />;
    case 'unconfirmed':
      return (
        <div className="space-y-4">
          <p>
            Your place is held
            {heldUntil &&
              ` until ${formatTime(heldUntil, event.timezone)} on ${formatDay(heldUntil, event.timezone)}`}
            . Do you come?
          </p>
          <Button size="lg" disabled={act.isPending} onClick={() => act.mutate('confirm')}>
            Yes, I confirm my place
          </Button>
        </div>
      );
    case 'unpaid':
      return <Pay ticket={ticket} />;
    case 'waiting':
      return (
        <div className="space-y-4">
          <p role="status">
            You are on the waiting list. You get an email as soon as a place is free for you.
          </p>
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate('cancel')}>
            Stop waiting
          </Button>
        </div>
      );
    case 'cancelled':
      return (
        <p role="status">This ticket was given back or cancelled. It is not valid any more.</p>
      );
    case 'expired':
      return (
        <p role="status">
          This place was not confirmed in time and went to somebody else. Please register again.
        </p>
      );
  }
}

function TicketView({ code }: { code: string }) {
  const { ticket, act } = useTicket(code);
  const [isErased, setErased] = useState(false);
  if (isErased) {
    return (
      <p role="status">
        Everything about you is deleted, and the ticket with it. Only payments stay, without your
        name, because tax law wants them.
      </p>
    );
  }
  return (
    <QueryState query={ticket}>
      {(data) => {
        const { name, slug, timezone, startsAt, endsAt } = data.event;
        const [first, last] = [formatDay(startsAt, timezone), formatDay(endsAt, timezone)];
        return (
          <>
            <title>{`Ticket for ${name}`}</title>
            {/* The address is the ticket, so no search engine may keep it */}
            <meta name="robots" content="noindex" />
            <header className="space-y-1">
              <h1 className="display text-3xl">{name}</h1>
              <p className="text-muted-foreground">
                {first === last ? first : `${first} to ${last}`}
              </p>
            </header>
            <Content ticket={data} act={act} />
            {data.status === 'confirmed' && (
              <>
                <MyTeam code={code} timezone={timezone} />
                <MyDay code={code} timezone={timezone} />
              </>
            )}
            {act.error && (
              <p role="alert" className="text-destructive">
                {act.error.message}
              </p>
            )}
            <MyData code={code} onErased={() => setErased(true)} />
            {slug && (
              <p>
                <a href={`/e/${slug}`} className="underline">
                  Schedule and everything about the event
                </a>
              </p>
            )}
          </>
        );
      }}
    </QueryState>
  );
}

/** One ticket. Whoever has this address has the ticket, so nobody has to sign in. */
export function TicketPage() {
  const { code = '' } = useParams();
  return (
    <PublicRoot key={code}>
      <main className="mx-auto max-w-md space-y-6 px-4 py-10">
        <TicketView code={code} />
      </main>
    </PublicRoot>
  );
}
