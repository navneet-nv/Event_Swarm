import type { SpeechToText } from '../speech.ts';
import { openLine } from './socket.ts';

type Options = { apiKey: string; url?: string; model?: string };
const RATE = 16_000;
/** It hangs up after about 12 seconds without a sound. */
const SIGNAL_MS = 4000;

type Results = {
  is_final?: boolean;
  from_finalize?: boolean;
  channel?: { alternatives?: { transcript?: string }[] };
};

export function createDeepgramEars({
  apiKey,
  url = 'wss://api.deepgram.com/v1/listen',
  model = 'nova-3',
}: Options): SpeechToText {
  return {
    name: `deepgram ${model}`,
    sampleRate: RATE,
    async open(language, { onPartial, onFinal, onError }) {
      // A long sentence comes in several parts, each final by itself
      let parts: string[] = [];
      const query = new URLSearchParams({
        model,
        language,
        encoding: 'linear16',
        sample_rate: String(RATE),
        channels: '1',
        interim_results: 'true',
        smart_format: 'true',
      });
      const line = await openLine(
        'Deepgram',
        `${url}?${query.toString()}`,
        { Authorization: `Token ${apiKey}` },
        {
          onLost: onError,
          onMessage(message) {
            if (message['type'] !== 'Results') return;
            const { is_final: isFinal, from_finalize: isEnd, channel } = message as Results;
            const text = channel?.alternatives?.[0]?.transcript ?? '';
            const all = [...parts, text].filter(Boolean).join(' ');
            if (isFinal) parts = [all];
            if (isEnd) {
              parts = [];
              onFinal(all);
            } else if (text) onPartial(all);
          },
        },
      );
      const signals = setInterval(() => line.send({ type: 'KeepAlive' }), SIGNAL_MS);
      return {
        send: (pcm) => line.send(pcm),
        finish: () => line.send({ type: 'Finalize' }),
        close() {
          clearInterval(signals);
          line.send({ type: 'CloseStream' });
          line.close();
        },
      };
    },
  };
}
