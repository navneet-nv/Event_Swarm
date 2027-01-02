import {
  can,
  MAX_CALLS,
  type Event,
  type Role,
  type Session,
  type VoiceLanguage,
} from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { LanguageSelect } from '@/features/assistant/voice/LanguageSelect';
import { useSchedule } from '@/features/events/api';
import { useMessageStatus, usePrepareMessage } from '@/features/messages/api';
import { peopleOf, WhoGetsIt, type Audience } from '@/features/messages/WhoGetsIt';
import { useOrganization } from '@/features/organizations/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';
import { CallLists } from './CallLists';

type ComposeProps = { orgId: string; role: Role; event: Event; sessions: Session[] };

function Compose({ orgId, role, event, sessions }: ComposeProps) {
  const prepare = usePrepareMessage(orgId);
  const [say, setSay] = useState('');
  const [question, setQuestion] = useState('');
  const [language, setLanguage] = useState<VoiceLanguage>('en');
  // Calling everybody is never what somebody wants without thinking about it
  const [chosen, setChosen] = useState<Audience>({ kind: 'sessions', ids: [] });
  const personIds = peopleOf(sessions, chosen);
  const isTooMany = personIds.length > MAX_CALLS;
  const submit = (form: FormEvent) => {
    form.preventDefault();
    const action = { kind: 'phone.start_calls' as const, say, question, language, personIds };
    prepare.mutate({ eventId: event.id, action, reason: '' });
  };
  if (prepare.data) {
    return (
      <div className="space-y-3">
        <p>Look at it once more. Nobody is called before it is approved.</p>
        <ProposalCard orgId={orgId} role={role} proposalId={prepare.data.id} known={prepare.data} />
        <Button
          variant="outline"
          onClick={() => {
            setSay('');
            setQuestion('');
            prepare.reset();
          }}
        >
          Prepare another one
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <WhoGetsIt
        question="Who should be called?"
        event={event}
        sessions={sessions}
        value={chosen}
        onChange={setChosen}
      />
      <TextArea
        label="What should they know?"
        hint="Said word for word. Before it, the voice greets them by name and says that it is an AI and who it calls for."
        value={say}
        rows={3}
        maxLength={600}
        onChange={({ target }) => setSay(target.value)}
      />
      <TextField
        label="What should they answer? (optional)"
        value={question}
        maxLength={200}
        placeholder="Can you be there at half past nine?"
        onChange={({ target }) => setQuestion(target.value)}
      />
      <LanguageSelect label="They speak" value={language} onChange={setLanguage} />
      {prepare.error && (
        <p role="alert" className="text-sm text-destructive">
          {prepare.error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={!say.trim() || personIds.length === 0 || isTooMany || prepare.isPending}
        >
          Look at it before anybody is called
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {personIds.length === 1 ? '1 person' : `${personIds.length || 'No'} people`}
          {isTooMany && `. At most ${MAX_CALLS} can be called at once`}
        </span>
      </div>
    </form>
  );
}

/** Calling people with an AI voice, and what they answered. */
export function CallsPage() {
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
            <h1 className="display text-3xl">Calls</h1>
            <p className="text-muted-foreground">
              An AI voice calls people, tells them what you wrote, asks your question and writes
              down the answer. Nobody is called before somebody approves it, and only between 9:00
              and 21:00 at the event.
            </p>
            {status.data?.phone === false && (
              <p role="status">
                No phone service is connected to this server. You can prepare calls and practise
                them here, but nobody is called yet.
              </p>
            )}
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <>
                  <section aria-labelledby="new-call" className="space-y-4">
                    <h2 id="new-call" className="display text-xl">
                      New call
                    </h2>
                    <Compose orgId={orgId} role={role} event={event} sessions={sessions} />
                  </section>
                  <section aria-labelledby="called" className="space-y-4">
                    <h2 id="called" className="display text-xl">
                      What people said
                    </h2>
                    <CallLists orgId={orgId} eventId={eventId} />
                  </section>
                </>
              ) : (
                <p>Only people who plan events can call somebody.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
