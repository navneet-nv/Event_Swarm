import type { VoiceLanguage } from '@elswarm/shared';
import { MicIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { LanguageSelect } from './LanguageSelect';
import { useVoice, type VoiceState } from './use-voice';

const STATE_TEXT: Record<Exclude<VoiceState, 'off'>, string> = {
  connecting: 'Connecting…',
  listening: 'Listening. Just speak.',
  thinking: 'Thinking…',
  speaking: 'Speaking. You can interrupt at any time.',
};
type Props = {
  /** See useAssistant. */
  place: string;
  conversationId: string | null;
  /** A question was understood. Its run has everything that follows. */
  onRun: (runId: string) => void;
  /** While a typed question is being answered. */
  isBusy: boolean;
};

/** The button to talk, and what happens at this moment. The words are in the conversation. */
export function VoicePanel({ isBusy, place, conversationId, onRun }: Props) {
  const [language, setLanguage] = useState<VoiceLanguage>('multi');
  const voice = useVoice({
    path: `${place}/voice`,
    bodyOf: (spoken) => ({ conversationId, language: spoken }),
    onMessage: (message) => {
      if (message.type === 'run') onRun(message.runId);
    },
  });
  const { state, heard, problem, latency } = voice;
  return (
    <section aria-label="Talk to the assistant" className="space-y-3 rounded-lg border p-4">
      {state === 'off' ? (
        <div className="flex flex-wrap items-end gap-3">
          <Button disabled={isBusy} onClick={() => void voice.start(language)}>
            <MicIcon aria-hidden="true" />
            Talk
          </Button>
          <LanguageSelect label="I speak" value={language} onChange={setLanguage} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span
            aria-hidden="true"
            className={`size-3 rounded-full ${state === 'listening' ? 'animate-pulse bg-primary' : 'bg-muted-foreground'}`}
          />
          <p role="status" className="flex-1">
            {STATE_TEXT[state]}
          </p>
          {state === 'speaking' && (
            <Button variant="outline" onClick={voice.interrupt}>
              Interrupt
            </Button>
          )}
          <Button variant="destructive" onClick={voice.stop}>
            End talk
          </Button>
        </div>
      )}
      {heard && <p className="text-muted-foreground">{heard}…</p>}
      {latency !== null && state !== 'off' && (
        <p className="text-sm text-muted-foreground">
          Last answer after {(latency / 1000).toFixed(1)} seconds
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      {state === 'off' && (
        <p className="text-sm text-muted-foreground">
          What you say is turned into text by a speech service. The sound is not kept.
        </p>
      )}
    </section>
  );
}
