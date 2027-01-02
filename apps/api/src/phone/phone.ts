import type { WebSocket } from 'ws';

export type NewCall = {
  /** With + and the country code. */
  to: string;
  /** Where the service connects the sound to when somebody answers. */
  lineUrl: string;
  /** Where the service tells how the call ended. */
  statusUrl: string;
  ringSeconds: number;
  maxSeconds: number;
};

/** What the service said. Anything unclear, such as no answer in time, has to be thrown instead. */
export type DialResult =
  | { kind: 'started'; providerId: string }
  /** This number cannot be called, now or later. */
  | { kind: 'refused'; reason: string }
  /** Not this time, for a reason that has nothing to do with this number. */
  | { kind: 'later'; reason: string };

/** News about a call that nobody has talked in. */
export type CallNews = { status: 'no_answer' | 'failed'; problem: string };

type LineEvents = {
  /** The line is open in both directions. */
  onOpen: () => void;
  /** Sound from the phone: 16-bit PCM at `PHONE_RATE`. */
  onSound: (pcm: Buffer) => void;
  /** The phone has played everything up to this mark. Also told for what was thrown away. */
  onMark: (name: string) => void;
};
/** The sound of one call. */
export type PhoneLine = {
  play(pcm: Buffer): void;
  mark(name: string): void;
  /** Throws away what was not played yet. */
  clear(): void;
};

/** In samples per second. The same on every phone in the world. */
export const PHONE_RATE = 8000;

/** A service that makes phone calls. Each one is a file in this folder. */
export type PhoneService = {
  name: string;
  dial(call: NewCall): Promise<DialResult>;
  hangUp(providerId: string): Promise<void>;
  openLine(socket: WebSocket, events: LineEvents): PhoneLine;
  /** Reads what was posted to `statusUrl`. null = nothing that we have to know. */
  readNews(body: unknown): CallNews | null;
};
