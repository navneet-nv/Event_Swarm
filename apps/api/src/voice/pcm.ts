/** 16-bit PCM, little-endian, mono. Two bytes are one sample. */
export const BYTES = 2;

export const durationMs = (pcm: Buffer, sampleRate: number) =>
  (pcm.length / BYTES / sampleRate) * 1000;

/** Loudness from 0 to 1. */
export function loudness(pcm: Buffer): number {
  const samples = Math.floor(pcm.length / BYTES);
  if (samples === 0) return 0;
  let sum = 0;
  for (let at = 0; at < samples; at += 1) sum += (pcm.readInt16LE(at * BYTES) / 32_768) ** 2;
  return Math.sqrt(sum / samples);
}

/** Converts a stream of sound piece by piece. Between two samples it takes the line between them. */
export function createResampler(from: number, to: number): (pcm: Buffer) => Buffer {
  if (from === to) return (pcm) => pcm;
  const step = from / to;
  let previous = 0;
  /** Where the next sample is, counted from the first one of the piece. -1 is the last one before it. */
  let position = 0;
  return (pcm) => {
    const samples = Math.floor(pcm.length / BYTES);
    const out: number[] = [];
    const sampleAt = (at: number) => (at < 0 ? previous : pcm.readInt16LE(at * BYTES));
    for (; Math.floor(position) + 1 < samples; position += step) {
      const left = Math.floor(position);
      const part = position - left;
      out.push(Math.round(sampleAt(left) * (1 - part) + sampleAt(left + 1) * part));
    }
    if (samples > 0) previous = pcm.readInt16LE((samples - 1) * BYTES);
    position -= samples;
    const result = Buffer.alloc(out.length * BYTES);
    for (const [at, value] of out.entries()) result.writeInt16LE(value, at * BYTES);
    return result;
  };
}

const TAPS = 48;
/**
 * Takes out the tones above `cutoff`. Before sound is converted to a much lower rate, this is needed:
 * tones that the lower rate cannot carry would come back as others that nobody made.
 */
export function createLowPass(sampleRate: number, cutoff: number): (pcm: Buffer) => Buffer {
  const middle = (TAPS - 1) / 2;
  const raw = Array.from({ length: TAPS }, (_, at) => {
    const x = (2 * Math.PI * cutoff * (at - middle)) / sampleRate;
    const window = 0.54 - 0.46 * Math.cos((2 * Math.PI * at) / (TAPS - 1));
    return (x === 0 ? 1 : Math.sin(x) / x) * window;
  });
  const sum = raw.reduce((total, value) => total + value, 0);
  const weights = Float64Array.from(raw, (value) => value / sum);
  let before = new Int16Array(TAPS - 1);
  return (pcm) => {
    const samples = Math.floor(pcm.length / BYTES);
    const all = new Int16Array(before.length + samples);
    all.set(before);
    for (let at = 0; at < samples; at += 1) all[before.length + at] = pcm.readInt16LE(at * BYTES);
    const out = Buffer.alloc(samples * BYTES);
    for (let at = 0; at < samples; at += 1) {
      let value = 0;
      for (let tap = 0; tap < TAPS; tap += 1) value += (weights[tap] ?? 0) * (all[at + tap] ?? 0);
      out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(value))), at * BYTES);
    }
    before = all.slice(samples);
    return out;
  };
}

/** Networks cut sound anywhere. This keeps half a sample for the next piece. */
export function createAligner(): (bytes: Uint8Array) => Buffer {
  let rest = Buffer.alloc(0);
  return (bytes) => {
    const all = Buffer.concat([rest, bytes]);
    const whole = all.length - (all.length % BYTES);
    rest = all.subarray(whole);
    return all.subarray(0, whole);
  };
}
