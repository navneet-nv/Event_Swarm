import type { Env } from '../config/env.ts';
import { createDeepgramEars } from './providers/deepgram.ts';
import { createElevenLabsMouth } from './providers/elevenlabs.ts';
import { createOpenAiEars, createOpenAiMouth } from './providers/openai.ts';
import { createSarvamEars, createSarvamMouth } from './providers/sarvam.ts';
import type { SpeechToText, TextToSpeech } from './speech.ts';

export type Voice = { ears: SpeechToText; mouth: TextToSpeech };

/** The key of the assistant is good for speech as well when it is a key of OpenAI. */
const openAiKey = ({ AI_API_KEY, AI_BASE_URL }: Env) =>
  new URL(AI_BASE_URL).hostname === 'api.openai.com' ? AI_API_KEY : undefined;

function createEars(env: Env): SpeechToText | null {
  const openAi = openAiKey(env);
  const { DEEPGRAM_API_KEY: deepgram, SARVAM_API_KEY: sarvam } = env;
  const all = {
    openai: () =>
      openAi ? createOpenAiEars({ apiKey: openAi, model: env.VOICE_OPENAI_EARS }) : null,
    deepgram: () => (deepgram ? createDeepgramEars({ apiKey: deepgram }) : null),
    sarvam: () => (sarvam ? createSarvamEars({ apiKey: sarvam }) : null),
  };
  return all[env.VOICE_EARS]();
}

function createMouth(env: Env): TextToSpeech | null {
  const openAi = openAiKey(env);
  const { ELEVENLABS_API_KEY: elevenLabs, ELEVENLABS_VOICE_ID: voiceId } = env;
  const { SARVAM_API_KEY: sarvam, SARVAM_SPEAKER: speaker } = env;
  const all = {
    openai: () =>
      openAi
        ? createOpenAiMouth({
            apiKey: openAi,
            model: env.VOICE_OPENAI_MOUTH,
            voice: env.VOICE_OPENAI_VOICE,
          })
        : null,
    elevenlabs: () =>
      elevenLabs && voiceId
        ? createElevenLabsMouth({ apiKey: elevenLabs, voiceId, model: env.ELEVENLABS_MODEL })
        : null,
    sarvam: () => (sarvam && speaker ? createSarvamMouth({ apiKey: sarvam, speaker }) : null),
  };
  return all[env.VOICE_MOUTH]();
}

/** null = a key is missing. Then the assistant can be typed to, and the page offers no microphone. */
export function createVoice(env: Env): Voice | null {
  const [ears, mouth] = [createEars(env), createMouth(env)];
  return ears && mouth ? { ears, mouth } : null;
}
