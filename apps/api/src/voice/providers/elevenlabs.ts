import { createAligner } from '../pcm.ts';
import { SpeechError, type TextToSpeech } from '../speech.ts';

type Options = { apiKey: string; voiceId: string; model: string; url?: string };
const RATE = 24_000;
const START_MS = 8000;

export function createElevenLabsMouth({
  apiKey,
  voiceId,
  model,
  url = 'https://api.elevenlabs.io',
}: Options): TextToSpeech {
  return {
    name: `elevenlabs ${model}`,
    sampleRate: RATE,
    open(language) {
      async function* speak(text: string, signal: AbortSignal): AsyncGenerator<Buffer> {
        const query = `output_format=pcm_${RATE}`;
        const address = `${url}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?${query}`;
        const timer = new AbortController();
        const timeout = setTimeout(() => timer.abort(), START_MS);
        let response: Response;
        try {
          response = await fetch(address, {
            method: 'POST',
            headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text,
              model_id: model,
              // For a mix of languages it has to find out by itself
              ...(language !== 'multi' && { language_code: language }),
            }),
            signal: AbortSignal.any([signal, timer.signal]),
          });
        } catch {
          if (signal.aborted) return;
          throw new SpeechError('ElevenLabs could not be reached');
        } finally {
          clearTimeout(timeout);
        }
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new SpeechError(`ElevenLabs answered with ${response.status}`);
        }
        const align = createAligner();
        try {
          for await (const bytes of response.body as ReadableStream<Uint8Array>) yield align(bytes);
        } catch {
          if (!signal.aborted) throw new SpeechError('ElevenLabs stopped in the middle');
        }
      }
      return Promise.resolve({ speak, close: () => undefined });
    },
  };
}
