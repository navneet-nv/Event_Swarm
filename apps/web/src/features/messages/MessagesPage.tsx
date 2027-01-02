import {
  can,
  MAX_RECIPIENTS,
  unknownPlaceholders,
  type Event,
  type Role,
  type Session,
} from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';
import { useMessageStatus, usePrepareMessage } from './api';
import { CampaignList } from './CampaignList';
import { useTicketHolders } from '@/features/tickets/api';
import { peopleOf, WhoGetsIt, type Audience } from './WhoGetsIt';

type ComposeProps = { orgId: string; role: Role; event: Event; sessions: Session[] };

function Compose({ orgId, role, event, sessions }: ComposeProps) {
  const prepare = usePrepareMessage(orgId);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<Audience>({ kind: 'schedule' });
  const holders = useTicketHolders(orgId, event.id, chosen.kind === 'tickets');
  const personIds = peopleOf(sessions, chosen, holders.data);
  const isTooMany = personIds.length > MAX_RECIPIENTS;
  const [unknown] = unknownPlaceholders(`${subject} ${text}`);
  const submit = (form: FormEvent) => {
    form.preventDefault();
    const action = { kind: 'message.send_campaign' as const, subject, text, personIds };
    prepare.mutate({ eventId: event.id, action, reason: '' });
  };
  if (prepare.data) {
    return (
      <div className="space-y-3">
        <p>Look at it once more. Nothing is sent before it is approved.</p>
        <ProposalCard orgId={orgId} role={role} proposalId={prepare.data.id} known={prepare.data} />
        <Button
          variant="outline"
          onClick={() => {
            setSubject('');
            setText('');
            prepare.reset();
          }}
        >
          Write another one
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <WhoGetsIt
        question="Who gets it?"
        event={event}
        sessions={sessions}
        hasTickets
        value={chosen}
        onChange={setChosen}
      />
      <TextField
        label="Subject"
        value={subject}
        maxLength={200}
        onChange={({ target }) => setSubject(target.value)}
      />
      <TextArea
        label="Text"
        hint="{{name}} becomes the name of each person, {{event}} the name of the event and {{link}} its public page."
        value={text}
        rows={8}
        maxLength={5000}
        onChange={({ target }) => setText(target.value)}
      />
      {unknown !== undefined && (
        <p role="alert" className="text-sm text-destructive">
          {`{{${unknown}}}`} cannot be filled in.
        </p>
      )}
      {prepare.error && (
        <p role="alert" className="text-sm text-destructive">
          {prepare.error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={
            !subject.trim() ||
            !text.trim() ||
            personIds.length === 0 ||
            isTooMany ||
            unknown !== undefined ||
            prepare.isPending
          }
        >
          Look at it before it goes out
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {holders.isLoading
            ? 'Counting…'
            : personIds.length === 1
              ? '1 person'
              : `${personIds.length || 'No'} people`}
          {isTooMany && `. At most ${MAX_RECIPIENTS} can be written to at once`}
        </span>
      </div>
    </form>
  );
}

/** Writing to the people of an event, and what became of it. */
export function MessagesPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const status = useMessageStatus(orgId);
  return (
    <QueryState query={schedule}>
      {({ event, sessions }) => (
        <div className="space-y-10">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">Messages</h1>
            <p className="text-muted-foreground">
              Emails to the people of this event. Each one shows who gets it and how it will look,
              and goes out when somebody approves it.
            </p>
            {status.data?.email === false && (
              <p role="status">
                No email service is connected to this server. You can prepare messages, but not send
                them yet.
              </p>
            )}
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <>
                  <section aria-labelledby="new-message" className="space-y-4">
                    <h2 id="new-message" className="display text-xl">
                      New message
                    </h2>
                    <Compose orgId={orgId} role={role} event={event} sessions={sessions} />
                  </section>
                  <section aria-labelledby="sent" className="space-y-4">
                    <h2 id="sent" className="display text-xl">
                      Sent
                    </h2>
                    <CampaignList orgId={orgId} eventId={eventId} />
                  </section>
                </>
              ) : (
                <p>Only people who plan events can write messages.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
