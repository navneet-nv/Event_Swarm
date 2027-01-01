import type { VoiceLanguage } from '@elswarm/shared';
import { MicIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useVoice, type VoiceState } from './use-voice';

const STATE_TEXT: Record<Exclude<VoiceState, 'off'>, string> = {
  connecting: 'Connecting…',
  listening: 'Listening. Just speak.',
  thinking: 'Thinking…',
  speaking: 'Speaking. You can interrupt at any time.',
};
const LANGUAGE_TEXT: Record<VoiceLanguage, string> = {
  multi: 'Hindi and English, mixed',
  hi: 'Hindi',
  en: 'English',
};

type Props = Parameters<typeof useVoice>[0] & {
  /** While a typed question is being answered. */
  isBusy: boolean;
};

/** The button to talk, and what happens at this moment. The words are in the conversation. */
export function VoicePanel({ isBusy, ...options }: Props) {
  const id = useId();
  const [language, setLanguage] = useState<VoiceLanguage>('multi');
  const voice = useVoice(options);
  const { state, heard, problem, latency } = voice;
  return (
    <section aria-label="Talk to the assistant" className="space-y-3 rounded-lg border p-4">
      {state === 'off' ? (
        <div className="flex flex-wrap items-end gap-3">
          <Button disabled={isBusy} onClick={() => void voice.start(language)}>
            <MicIcon aria-hidden="true" />
            Talk
          </Button>
          <div>
            <Label htmlFor={id} className="mb-1.5">
              I speak
            </Label>
            <NativeSelect
              id={id}
              value={language}
              onChange={(event) => setLanguage(event.target.value as VoiceLanguage)}
            >
              {Object.entries(LANGUAGE_TEXT).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </NativeSelect>
          </div>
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
