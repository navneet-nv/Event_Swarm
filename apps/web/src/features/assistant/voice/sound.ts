import { VOICE_SAMPLE_RATE } from '@elswarm/shared';
// As a file of its own: the security rules of the site do not allow code inside an address
import recorderUrl from './recorder.worklet.js?url&no-inline';

const PROGRESS_MS = 100;

function toBase64(buffer: ArrayBuffer): string {
  let text = '';
  for (const byte of new Uint8Array(buffer)) text += String.fromCharCode(byte);
  return btoa(text);
}
function fromBase64(text: string): Int16Array<ArrayBuffer> {
  const letters = atob(text);
  const bytes = new Uint8Array(letters.length);
  for (let at = 0; at < letters.length; at += 1) bytes[at] = letters.charCodeAt(at);
  return new Int16Array(bytes.buffer);
}

/** Why there is no microphone, in words for a person. */
function problemOf(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') {
    return 'The browser may not use the microphone. Allow it in the address bar and try again.';
  }
  if (name === 'NotFoundError') return 'There is no microphone on this device.';
  return 'The microphone could not be started. Another program may be using it.';
}

export type Sound = {
  /** Plays a piece after everything that is waiting. */
  play(turn: number, data: string): void;
  /** Silence, now. */
  clear(): void;
  stop(): void;
};

type Options = {
  onPiece: (data: string) => void;
  /** How much of an answer was really heard, in milliseconds. */
  onPlayed: (turn: number, ms: number) => void;
};

/** The microphone and the loudspeaker. Has to begin with a click, or browsers refuse the sound. */
export async function startSound({ onPiece, onPlayed }: Options): Promise<Sound> {
  const context = new AudioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // Without this the assistant would hear itself and interrupt itself
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    await context.audioWorklet.addModule(recorderUrl);
    await context.resume();
  } catch (error) {
    await context.close();
    throw new Error(problemOf(error), { cause: error });
  }
  const recorder = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0 });
  recorder.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onPiece(toBase64(data));
  context.createMediaStreamSource(stream).connect(recorder);

  let waiting = new Set<AudioBufferSourceNode>();
  /** When the next piece begins, and the pieces of this answer so far. */
  let nextAt = 0;
  let current = { turn: 0, pieces: [] as { from: number; to: number }[] };
  const report = () => {
    const now = context.currentTime;
    const played = current.pieces.reduce(
      (sum, { from, to }) => sum + Math.max(0, Math.min(now, to) - from),
      0,
    );
    if (current.turn > 0) onPlayed(current.turn, played * 1000);
  };
  const progress = setInterval(() => {
    if (waiting.size > 0) report();
  }, PROGRESS_MS);

  const clear = () => {
    for (const source of waiting) {
      source.onended = null;
      source.stop();
    }
    waiting = new Set();
    nextAt = 0;
  };
  return {
    play(turn, data) {
      if (turn !== current.turn) current = { turn, pieces: [] };
      const samples = fromBase64(data);
      if (samples.length === 0) return;
      const buffer = context.createBuffer(1, samples.length, VOICE_SAMPLE_RATE);
      buffer.copyToChannel(
        Float32Array.from(samples, (value) => value / 32_768),
        0,
      );
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      // A little later than now, so that a slow network makes no gaps at the beginning
      const from = Math.max(nextAt, context.currentTime + 0.05);
      nextAt = from + buffer.duration;
      current.pieces.push({ from, to: nextAt });
      waiting.add(source);
      source.onended = () => {
        waiting.delete(source);
        if (waiting.size === 0) report();
      };
      source.start(from);
    },
    clear,
    stop() {
      clearInterval(progress);
      clear();
      for (const track of stream.getTracks()) track.stop();
      void context.close();
    },
  };
}
