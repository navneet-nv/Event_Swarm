import { setTimeout as sleep } from 'node:timers/promises';
import type { Listener, SpeechToText, TextToSpeech } from '../../src/voice/speech.ts';

/** A tone that counts as speech, or silence. */
export function sound(ms: number, rate: number, isLoud = true): Buffer {
  const samples = Math.round((ms / 1000) * rate);
  const pcm = Buffer.alloc(samples * 2);
  if (!isLoud) return pcm;
  for (let at = 0; at < samples; at += 1) {
    pcm.writeInt16LE(Math.round(Math.sin((at / rate) * 2 * Math.PI * 200) * 8000), at * 2);
  }
  return pcm;
}

/** Understands whatever the test wants: one text for each sentence, the last one again and again. */
export function fakeEars(...texts: string[]) {
  const heard: number[] = [];
  let line: Listener | null = null;
  const ears: SpeechToText = {
    name: 'fake ears',
    sampleRate: 16_000,
    open(_language, listener) {
      line = listener;
      let bytes = 0;
      return Promise.resolve({
        send: (pcm) => void (bytes += pcm.length),
        finish() {
          const text = texts[Math.min(heard.length, texts.length - 1)] ?? '';
          heard.push((bytes / 2 / 16_000) * 1000);
          bytes = 0;
          setTimeout(() => {
            listener.onPartial(text.split(' ')[0] ?? '');
            listener.onFinal(text);
          }, 5);
        },
        close: () => undefined,
      });
    },
  };
  return { ears, heard, break: () => line?.onError(new Error('fake ears broke')) };
}

/** Makes 10 ms of sound for each letter, in two pieces. */
export function fakeMouth({ delayMs = 0, fails = false } = {}) {
  const spoken: string[] = [];
  const mouth: TextToSpeech = {
    name: 'fake mouth',
    sampleRate: 24_000,
    open: () =>
      Promise.resolve({
        async *speak(text, signal) {
          if (fails) throw new Error('fake mouth broke');
          spoken.push(text);
          for (let half = 0; half < 2; half += 1) {
            if (delayMs) await sleep(delayMs);
            if (signal.aborted) return;
            yield sound(text.length * 5, 24_000);
          }
        },
        close: () => undefined,
      }),
  };
  return { mouth, spoken };
}
