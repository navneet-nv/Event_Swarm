import { can, unknownPlaceholders, type Event, type Role, type Session } from '@elswarm/shared';
import { useId, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useSchedule } from '@/features/events/api';
import { formatTime } from '@/features/events/format';
import { useOrganization } from '@/features/organizations/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';
import { useMessageStatus, usePrepareMessage } from './api';
import { CampaignList } from './CampaignList';

const peopleOf = (sessions: Session[]) => [
  ...new Set(sessions.flatMap(({ people }) => people.map(({ personId }) => personId))),
];

type WhoProps = {
  event: Event;
  sessions: Session[];
  /** null is everybody in the schedule. */
  value: string[] | null;
  onChange: (value: string[] | null) => void;
};

function WhoGetsIt({ event, sessions, value, onChange }: WhoProps) {
  const name = useId();
  const choices = [
    { label: 'Everybody in the schedule', isOn: value === null, set: null },
    { label: 'The people of some sessions', isOn: value !== null, set: [] },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Who gets it?</legend>
      {choices.map(({ label, isOn, set }) => (
        <Label key={label} className="font-normal">
          <input
            type="radio"
            name={name}
            checked={isOn}
            onChange={() => onChange(set)}
            className="size-4 accent-primary"
          />
          {label}
        </Label>
      ))}
      {value && (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
          {sessions.map(({ id, title, startsAt, people }) => (
            <Label key={id} className="font-normal">
              <input
                type="checkbox"
                disabled={people.length === 0}
                checked={value.includes(id)}
                onChange={({ target }) =>
                  onChange(target.checked ? [...value, id] : value.filter((other) => other !== id))
                }
                className="size-4 accent-primary"
              />
              {formatTime(startsAt, event.timezone)} {title} ({people.length || 'nobody'})
            </Label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

type ComposeProps = { orgId: string; role: Role; event: Event; sessions: Session[] };

function Compose({ orgId, role, event, sessions }: ComposeProps) {
  const prepare = usePrepareMessage(orgId);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<string[] | null>(null);
  const personIds = peopleOf(chosen ? sessions.filter(({ id }) => chosen.includes(id)) : sessions);
  const [unknown] = unknownPlaceholders(`${subject} ${text}`);
  const submit = (form: FormEvent) => {
    form.preventDefault();
    const action = { kind: 'message.send_campaign' as const, subject, text, personIds };
    prepare.mutate({ eventId: event.id, action, reason: '' });
  };
  if (prepare.data) {
    return (
      <div className="space-y-3">
        <p>Nothing was sent yet. Look at it once more:</p>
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
      <WhoGetsIt event={event} sessions={sessions} value={chosen} onChange={setChosen} />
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
            unknown !== undefined ||
            prepare.isPending
          }
        >
          Look at it before it goes out
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {personIds.length === 1 ? '1 person' : `${personIds.length || 'No'} people`}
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
