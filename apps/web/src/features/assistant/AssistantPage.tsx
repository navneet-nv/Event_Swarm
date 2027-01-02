import { can, type Role, type Run } from '@elswarm/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';
import { useAiStatus, useAssistant } from './api';
import { VoicePanel } from './voice/VoicePanel';

const EXAMPLES = [
  'What is on tomorrow morning?',
  'Are there any clashes in the schedule?',
  'The opening is 30 minutes late',
];

type TurnProps = { orgId: string; role: Role; run: Run; draft: string };

/** One question with everything that happened until its answer. */
function Turn({ orgId, role, run, draft }: TurnProps) {
  const { text, events, status } = run;
  const answer = events.find((event) => event.type === 'answer')?.text ?? draft;
  const end = events.find((event) => event.type === 'finished');
  const isRunning = status === 'running';
  // A tool that is used twice in a row is one step for a person
  const steps = events
    .flatMap((event) => (event.type === 'tool.started' ? [event.label] : []))
    .filter((label, at, all) => label !== all[at - 1]);
  return (
    <li className="space-y-3">
      <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 break-words whitespace-pre-wrap">
        <span className="sr-only">You: </span>
        {text}
      </p>
      {steps.length > 0 && (
        <ul aria-label="Steps" className="space-y-1 text-sm text-muted-foreground">
          {steps.map((label, at) => (
            <li key={at}>{isRunning && at === steps.length - 1 && !draft ? `${label}…` : label}</li>
          ))}
        </ul>
      )}
      {answer && (
        <p className="max-w-[85%] break-words whitespace-pre-wrap">
          <span className="sr-only">Assistant: </span>
          {answer}
        </p>
      )}
      {isRunning && !answer && steps.length === 0 && (
        <p className="text-sm text-muted-foreground">Thinking…</p>
      )}
      {events.map(
        (event) =>
          event.type === 'proposal.created' && (
            <ProposalCard key={event.n} orgId={orgId} role={role} proposalId={event.proposalId} />
          ),
      )}
      {end?.status === 'cancelled' && (
        <p className="text-sm text-muted-foreground">You stopped this.</p>
      )}
      {end?.problem && (
        <p role="alert" className="text-sm text-destructive">
          {end.problem}
        </p>
      )}
    </li>
  );
}

type ChatProps = { orgId: string; eventId: string; role: Role; hasVoice: boolean };

function Chat({ orgId, eventId, role, hasVoice }: ChatProps) {
  const assistant = useAssistant(orgId, eventId);
  const { runs, draft, error, isBusy, ask } = assistant;
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const lastEvents = runs.at(-1)?.events.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [runs.length, lastEvents, draft]);

  const send = async (words: string) => {
    if (!words.trim() || isBusy) return;
    setText('');
    // A question that was not taken should not have to be typed again
    if (!(await ask(words))) setText(words);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(text);
  };
  return (
    <div className="space-y-6">
      {runs.length === 0 ? (
        <div className="space-y-3">
          <p>Ask about this event, or say what should change. For example:</p>
          <ul className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <li key={example}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void send(example)}
                >
                  {example}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <ol aria-label="Conversation" aria-live="polite" aria-busy={isBusy} className="space-y-8">
          {runs.map((run, at) => (
            <Turn
              key={run.id}
              orgId={orgId}
              role={role}
              run={run}
              draft={at === runs.length - 1 ? draft : ''}
            />
          ))}
        </ol>
      )}
      <div ref={end} />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {hasVoice && (
        <VoicePanel
          key={assistant.number}
          orgId={orgId}
          eventId={eventId}
          conversationId={assistant.conversationId}
          isBusy={isBusy}
          onRun={(runId) => void assistant.show(runId)}
        />
      )}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <TextField
          label="Message"
          className="min-w-52 flex-1"
          value={text}
          maxLength={2000}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
        {isBusy ? (
          <Button variant="outline" onClick={() => void assistant.stop()}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={!text.trim()}>
            Send
          </Button>
        )}
      </form>
      {runs.length > 0 && !isBusy && (
        <Button size="sm" variant="outline" onClick={assistant.startOver}>
          New conversation
        </Button>
      )}
    </div>
  );
}

export function AssistantPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const status = useAiStatus(orgId);
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-6">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">Assistant</h1>
            <p className="text-muted-foreground">
              It reads the schedule and prepares changes. You decide about each of them. AI can make
              mistakes. You can also{' '}
              <Link to="../connect" relative="path" className="underline">
                connect another AI app
              </Link>
              .
            </p>
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'agents:ask') ? (
                <QueryState query={status}>
                  {({ assistant, voice }) =>
                    assistant ? (
                      <Chat
                        key={eventId}
                        orgId={orgId}
                        eventId={eventId}
                        role={role}
                        hasVoice={voice}
                      />
                    ) : (
                      <p>
                        No AI model is connected to this server, so the assistant cannot answer.
                        Everything else works, and you can change the schedule by hand.
                      </p>
                    )
                  }
                </QueryState>
              ) : (
                <p>Your role does not allow you to use the assistant.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
