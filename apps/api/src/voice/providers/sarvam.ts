import type { VoiceLanguage } from '@elswarm/shared';
import { SpeechError, type SpeechToText, type TextToSpeech } from '../speech.ts';
import { createAligner } from '../pcm.ts';
import { openLine, type Line } from './socket.ts';
import { createSounds, type Sounds } from './sounds.ts';

const EARS_RATE = 16_000;
const MOUTH_RATE = 24_000;
/** It hangs up after a minute without a word. */
const SIGNAL_MS = 30_000;

const HEARS: Record<VoiceLanguage, string> = { en: 'en-IN', hi: 'hi-IN', multi: 'auto' };
const SPEAKS: Record<VoiceLanguage, string> = { en: 'en-IN', hi: 'hi-IN', multi: 'hi-IN' };

/** Speech recognition made in India, for Indian languages and for mixing them with English. */
export function createSarvamEars({
  apiKey,
  url = 'wss://api.sarvam.ai/speech-to-text-realtime/ws',
  model = 'saaras:v4',
}: {
  apiKey: string;
  url?: string;
  model?: string;
}): SpeechToText {
  return {
    name: `sarvam ${model}`,
    sampleRate: EARS_RATE,
    async open(language, { onPartial, onFinal, onError }) {
      const query = new URLSearchParams({
        model,
        language_code: HEARS[language],
        // We say when somebody speaks, as with every other recogniser
        endpointing: 'manual',
        encoding: 'linear16',
        sample_rate: String(EARS_RATE),
      });
      let hasStarted = false;
      const line = await openLine(
        'Sarvam speech recognition',
        `${url}?${query.toString()}`,
        { 'api-subscription-key': apiKey },
        {
          onLost: onError,
          onMessage(message) {
            if (message['event'] === 'transcript.partial') onPartial(String(message['text']));
            if (message['event'] === 'transcript.final') onFinal(String(message['text']));
            if (message['event'] === 'error' && message['is_fatal']) {
              const why = String(message['code']);
              onError(new SpeechError(`Sarvam speech recognition: ${why}`));
            }
          },
        },
      );
      return {
        send(pcm) {
          if (!hasStarted) line.send({ event: 'speech_start' });
          hasStarted = true;
          line.send({ event: 'audio_input', audio: pcm.toString('base64') });
        },
        finish() {
          hasStarted = false;
          line.send({ event: 'speech_end' });
        },
        close() {
          line.send({ event: 'end' });
          line.close();
        },
      };
    },
  };
}

/** It cannot be told to be quiet, so an interruption hangs up and the next sentence calls again. */
export function createSarvamMouth({
  apiKey,
  speaker,
  url = 'wss://api.sarvam.ai/text-to-speech/ws',
  model = 'bulbul:v4-flash',
}: {
  apiKey: string;
  speaker: string;
  url?: string;
  model?: string;
}): TextToSpeech {
  return {
    name: `sarvam ${model}`,
    sampleRate: MOUTH_RATE,
    async open(language) {
      let line: Line | null = null;
      let current: Sounds | null = null;
      const connect = async () => {
        const align = createAligner();
        const query = new URLSearchParams({ model, send_completion_event: 'true' });
        const opened = await openLine(
          'The Sarvam voice',
          `${url}?${query.toString()}`,
          { 'Api-Subscription-Key': apiKey },
          {
            onLost: (error) => {
              if (line === opened) line = null;
              current?.end(error);
            },
            onMessage(message) {
              const data = (message['data'] ?? {}) as Record<string, unknown>;
              if (message['type'] === 'audio') {
                current?.push(align(Buffer.from(String(data['audio']), 'base64')));
              }
              if (message['type'] === 'event' && data['event_type'] === 'final') current?.end();
              if (message['type'] === 'error') {
                current?.end(new SpeechError(`The Sarvam voice: ${String(data['code'])}`));
              }
            },
          },
        );
        opened.send({
          type: 'config',
          data: {
            language_code: SPEAKS[language],
            speaker,
            output_audio_codec: 'linear16',
            speech_sample_rate: MOUTH_RATE,
          },
        });
        line = opened;
        return opened;
      };
      await connect();
      const signals = setInterval(() => line?.send({ type: 'ping' }), SIGNAL_MS);
      return {
        async *speak(text, signal) {
          const using = line ?? (await connect());
          const sounds = createSounds();
          current = sounds;
          const stop = () => {
            using.close();
            if (line === using) line = null;
            sounds.end();
          };
          signal.addEventListener('abort', stop, { once: true });
          using.send({ type: 'text', data: { text } });
          using.send({ type: 'flush' });
          try {
            yield* sounds;
          } finally {
            signal.removeEventListener('abort', stop);
          }
        },
        close() {
          clearInterval(signals);
          line?.close();
        },
      };
    },
  };
}
