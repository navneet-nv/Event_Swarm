import type { Run } from '@elswarm/shared';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useAssistant } from './api';
import { VoicePanel } from './voice/VoicePanel';

type TurnProps = {
  run: Run;
  draft: string;
  /** What belongs to a prepared change. Visitors never see one. */
  renderProposal?: ((proposalId: string) => ReactNode) | undefined;
};

/** One question with everything that happened until its answer. */
function Turn({ run, draft, renderProposal }: TurnProps) {
  const { text, events, status } = run;
  const answer = events.find((event) => event.type === 'answer')?.text ?? draft;
  const end = events.find((event) => event.type === 'finished');
  const sources = events.flatMap((event) => (event.type === 'sources' ? event.titles : []));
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
      {sources.length > 0 && (
        <p className="text-sm text-muted-foreground">From: {sources.join(', ')}</p>
      )}
      {isRunning && !answer && steps.length === 0 && (
        <p className="text-sm text-muted-foreground">Thinking…</p>
      )}
      {events.map(
        (event) =>
          event.type === 'proposal.created' && (
            <Fragment key={event.n}>{renderProposal?.(event.proposalId)}</Fragment>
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

type ChatProps = {
  /** See useAssistant. */
  place: string;
  hasVoice: boolean;
  intro: string;
  examples: string[];
  onDone?: (() => void) | undefined;
  /** Written in the field at first. Somebody still has to send it. */
  draft?: string;
} & Pick<TurnProps, 'renderProposal'>;

/** A conversation by typing and talking. The same for organisers and for visitors. */
export function Chat(props: ChatProps) {
  const { place, hasVoice, intro, examples, onDone, renderProposal, draft = '' } = props;
  const assistant = useAssistant(place, onDone);
  const { runs, draft: answer, error, isBusy, ask } = assistant;
  const [text, setText] = useState(draft);
  const end = useRef<HTMLDivElement>(null);
  const lastEvents = runs.at(-1)?.events.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [runs.length, lastEvents, answer]);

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
          <p>{intro}</p>
          <ul className="flex flex-wrap gap-2">
            {examples.map((example) => (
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
              run={run}
              renderProposal={renderProposal}
              draft={at === runs.length - 1 ? answer : ''}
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
          place={place}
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
