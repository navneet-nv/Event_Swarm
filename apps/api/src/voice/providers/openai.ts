import type { VoiceLanguage } from '@elswarm/shared';
import { SpeechError, type SpeechToText, type TextToSpeech } from '../speech.ts';
import { openLine } from './socket.ts';
import { createSounds, type Sounds } from './sounds.ts';

type Options = { apiKey: string; url?: string; model: string };
const ADDRESS = 'wss://api.openai.com/v1/realtime';
const RATE = 24_000;
const FORMAT = { type: 'audio/pcm', rate: RATE };

const LANGUAGES: Record<VoiceLanguage, string[]> = { en: ['en'], hi: ['hi'], multi: ['hi', 'en'] };
/** A field of a message that should be a text. */
const textIn = (message: Record<string, unknown>, field: string) => {
  const value = message[field];
  return typeof value === 'string' ? value : '';
};

/** Live transcription. It has no speech detection of its own, so we say when a sentence is over. */
export function createOpenAiEars({ apiKey, url = ADDRESS, model }: Options): SpeechToText {
  return {
    name: `openai ${model}`,
    sampleRate: RATE,
    async open(language, { onPartial, onFinal, onError }) {
      /** The words of each sentence so far. */
      const texts = new Map<string, string>();
      const line = await openLine(
        'OpenAI speech recognition',
        `${url}?intent=transcription`,
        { Authorization: `Bearer ${apiKey}` },
        {
          onLost: onError,
          onMessage(message) {
            const type = textIn(message, 'type');
            const id = textIn(message, 'item_id');
            if (type.endsWith('input_audio_transcription.delta')) {
              const text = (texts.get(id) ?? '') + textIn(message, 'delta');
              texts.set(id, text);
              onPartial(text);
            } else if (type.endsWith('input_audio_transcription.completed')) {
              texts.delete(id);
              onFinal(textIn(message, 'transcript'));
            } else if (type.endsWith('input_audio_transcription.failed')) onFinal('');
            else if (type === 'error') {
              const { code, message: why } = message['error'] as Record<string, unknown>;
              // A sentence that was only a click: there is nothing to write down
              if (code === 'input_audio_buffer_commit_empty') onFinal('');
              else onError(new SpeechError(`OpenAI speech recognition: ${String(why)}`));
            }
          },
        },
      );
      line.send({
        type: 'session.update',
        session: {
          type: 'transcription',
          audio: {
            input: {
              format: FORMAT,
              transcription: { model, languages: LANGUAGES[language] },
              turn_detection: null,
            },
          },
        },
      });
      return {
        send: (pcm) =>
          line.send({ type: 'input_audio_buffer.append', audio: pcm.toString('base64') }),
        finish: () => line.send({ type: 'input_audio_buffer.commit' }),
        close: () => line.close(),
      };
    },
  };
}

const READ_ALOUD =
  'You are a voice that reads aloud. Say exactly the text you are given, word for word, in its own language, in a friendly and calm tone. Never answer it, translate it, or add anything.';

/** A speech model that only reads. The endpoint made for that ends in January 2027. */
export function createOpenAiMouth({
  apiKey,
  url = ADDRESS,
  model,
  voice,
}: Options & { voice: string }): TextToSpeech {
  return {
    name: `openai ${model}`,
    sampleRate: RATE,
    async open() {
      // Sound of a sentence that was interrupted can still arrive. Its ID keeps it out of the next one.
      const waiting: Sounds[] = [];
      const active = new Map<string, Sounds>();
      const failAll = (error: Error) => {
        for (const sounds of [...waiting.splice(0), ...active.values()]) sounds.end(error);
        active.clear();
      };
      const line = await openLine(
        'The OpenAI voice',
        `${url}?model=${encodeURIComponent(model)}`,
        { Authorization: `Bearer ${apiKey}` },
        {
          onLost: failAll,
          onMessage(message) {
            const response = (message['response'] ?? {}) as { id?: string; status?: string };
            const id = textIn(message, 'response_id') || (response.id ?? '');
            if (message['type'] === 'response.created') {
              const sounds = waiting.shift();
              if (sounds) active.set(id, sounds);
            } else if (message['type'] === 'response.output_audio.delta') {
              active.get(id)?.push(Buffer.from(textIn(message, 'delta'), 'base64'));
            } else if (message['type'] === 'response.done') {
              const isGood = response.status === 'completed' || response.status === 'cancelled';
              const error = new SpeechError(`The OpenAI voice ended as ${response.status ?? '?'}`);
              active.get(id)?.end(isGood ? undefined : error);
              active.delete(id);
            } else if (message['type'] === 'error') {
              const { code, message: why } = message['error'] as Record<string, unknown>;
              // Too late to cancel something that had just ended
              if (code === 'response_cancel_not_active') return;
              failAll(new SpeechError(`The OpenAI voice: ${String(why)}`));
            }
          },
        },
      );
      return {
        async *speak(text, signal) {
          const sounds = createSounds();
          waiting.push(sounds);
          const stop = () => {
            const [id] = [...active].find(([, candidate]) => candidate === sounds) ?? [];
            line.send({ type: 'response.cancel', ...(id && { response_id: id }) });
            sounds.end();
          };
          signal.addEventListener('abort', stop, { once: true });
          line.send({
            type: 'response.create',
            response: {
              // Each sentence by itself, so that it reads and does not talk
              conversation: 'none',
              output_modalities: ['audio'],
              instructions: READ_ALOUD,
              audio: { output: { format: FORMAT, voice } },
              input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }],
            },
          });
          try {
            yield* sounds;
          } finally {
            signal.removeEventListener('abort', stop);
          }
        },
        close: () => line.close(),
      };
    },
  };
}
