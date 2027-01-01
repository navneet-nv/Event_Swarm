import type { VoiceLanguage } from '@elswarm/shared';

/** What a recogniser tells while somebody speaks. */
export type Listener = {
  /** The words of the current sentence so far. They can still change. */
  onPartial: (text: string) => void;
  /** The whole sentence, after `finish`. Empty when there were no words in the sound. */
  onFinal: (text: string) => void;
  onError: (error: Error) => void;
};

/** One open line to a recogniser. It never decides who speaks: that is the work of vad.ts. */
export type Hearing = {
  send(pcm: Buffer): void;
  /** The person has stopped. Now the final text is wanted. */
  finish(): void;
  close(): void;
};

export type SpeechToText = {
  name: string;
  /** In samples per second. Audio is converted to this before it is sent. */
  sampleRate: number;
  open(language: VoiceLanguage, listener: Listener): Promise<Hearing>;
};

/** One open line to a voice. Opened once for a talk, because opening takes time. */
export type Speaking = {
  /** Sound for a sentence, in pieces as soon as they exist. */
  speak(text: string, signal: AbortSignal): AsyncIterable<Buffer>;
  close(): void;
};

export type TextToSpeech = {
  name: string;
  sampleRate: number;
  open(language: VoiceLanguage): Promise<Speaking>;
};

/** A provider did not do its part. The text says which one, never what was said. */
export class SpeechError extends Error {
  override name = 'SpeechError';
}
