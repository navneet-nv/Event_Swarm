import { durationMs, loudness } from './pcm.ts';

type Options = {
  sampleRate: number;
  /** Speech has to last this long before it counts, so that a cough does not. */
  startMs?: number;
  /** Silence that ends a sentence. Shorter is quicker, but cuts people off who think. */
  endMs?: number;
  /** Louder than the room by this factor. */
  factor?: number;
  /** Anything quieter than this is silence, however quiet the room is. */
  minimum?: number;
};

export type Vad = {
  /** Tells when somebody begins or stops to speak. Otherwise null. */
  push(pcm: Buffer): 'start' | 'end' | null;
  isSpeaking(): boolean;
  /** Harder to start while the agent speaks, because its own voice can come back. */
  setGuard(isOn: boolean): void;
};

const GUARD = 2;
/** The quietest moment in this time is how loud the room is. */
const ROOM_MS = 2000;

/**
 * Finds out when somebody speaks, from the loudness alone, compared with how loud the room is. Recognisers
 * have something like this too, but each in its own way and some not at all. With one of our own,
 * interrupting works the same with all of them.
 */
export function createVad(options: Options): Vad {
  const { sampleRate, startMs = 120, endMs = 650, factor = 3, minimum = 0.012 } = options;
  /** The last moments, oldest first. It begins with a guess, for somebody who speaks at once. */
  const recent = [{ level: minimum, ms: 0 }];
  let speakingMs = 0;
  let silentMs = 0;
  let isSpeaking = false;
  let isGuarded = false;
  return {
    push(pcm) {
      const level = loudness(pcm);
      const ms = durationMs(pcm, sampleRate);
      recent.push({ level, ms });
      let total = recent.reduce((sum, moment) => sum + moment.ms, 0);
      while (recent.length > 1 && total > ROOM_MS) total -= recent.shift()?.ms ?? 0;
      // Speech has gaps in which only the room is left. A fan has none, so it becomes the room.
      const room = Math.min(...recent.map((moment) => moment.level));
      const limit = Math.max(minimum, room * factor) * (isGuarded && !isSpeaking ? GUARD : 1);
      if (level >= limit) {
        speakingMs += ms;
        silentMs = 0;
      } else {
        silentMs += ms;
        // A short gap inside a word does not start the count again
        if (silentMs > 100) speakingMs = 0;
      }
      if (!isSpeaking && speakingMs >= startMs) {
        isSpeaking = true;
        return 'start';
      }
      if (isSpeaking && silentMs >= endMs) {
        isSpeaking = false;
        speakingMs = 0;
        return 'end';
      }
      return null;
    },
    isSpeaking: () => isSpeaking,
    setGuard(isOn) {
      isGuarded = isOn;
    },
  };
}
