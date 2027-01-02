import type { CallResult, CallTalk } from '@elswarm/shared';
import { PhoneIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAiStatus } from '@/features/assistant/api';
import { useVoice } from '@/features/assistant/voice/use-voice';
import { RESULT_TEXT } from './results';
import { Talk } from './Talk';

type Props = { orgId: string; proposalId: string };
type Result = { result: string; note: string | null };
const STATE_TEXT = {
  connecting: 'Connecting…',
  listening: 'It listens. Answer as the person would.',
  thinking: 'It thinks…',
  speaking: 'It speaks.',
};

/** The same call as on the phone, but here, with the person in front of the screen. */
export function PracticeCall({ orgId, proposalId }: Props) {
  const status = useAiStatus(orgId);
  const [lines, setLines] = useState<CallTalk['lines']>([]);
  const [result, setResult] = useState<Result | null>(null);
  const add = (by: 'agent' | 'person', text: string) =>
    setLines((all) => {
      const last = all.at(-1);
      // Sentences that belong together arrive one by one
      if (last?.by === by) return [...all.slice(0, -1), { by, text: `${last.text} ${text}` }];
      return [...all, { by, text }];
    });
  const voice = useVoice({
    path: `/orgs/${orgId}/proposals/${proposalId}/practice`,
    onMessage(message) {
      if (message.type === 'said') add('agent', message.text);
      if (message.type === 'heard' && message.isFinal) add('person', message.text);
      if (message.type === 'result') setResult({ result: message.result, note: message.note });
    },
  });
  if (!status.data?.assistant || !status.data.voice) return null;
  const { state, heard, problem } = voice;
  return (
    <section aria-label="Practise the call" className="space-y-3 rounded-lg bg-muted/50 p-3">
      {state === 'off' ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setLines([]);
            setResult(null);
            void voice.start();
          }}
        >
          <PhoneIcon aria-hidden="true" />
          Practise it here first
        </Button>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="flex-1">
            {STATE_TEXT[state]}
          </p>
          <Button size="sm" variant="destructive" onClick={voice.stop}>
            Hang up
          </Button>
        </div>
      )}
      {lines.length > 0 && <Talk label="The practised call" lines={lines} />}
      {heard && <p className="text-right text-muted-foreground">{heard}…</p>}
      {result && (
        <p role="status">
          <strong>It would write down:</strong>{' '}
          {RESULT_TEXT[result.result as CallResult] ?? result.result}
          {result.note && `. ${result.note}`}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}
