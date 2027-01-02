// The sound of telephones: one byte for each sample, with more steps for quiet sounds (G.711, mu-law).

const BIAS = 0x84;
const MAX = 32_635;

const DECODED = Int16Array.from({ length: 256 }, (_, byte) => {
  const code = ~byte & 0xff;
  const exponent = (code >> 4) & 0x07;
  const size = (((code & 0x0f) << 3) + BIAS) * 2 ** exponent - BIAS;
  return code & 0x80 ? -size : size;
});

function encode(sample: number): number {
  const sign = sample < 0 ? 0x80 : 0;
  const size = Math.min(Math.abs(sample), MAX) + BIAS;
  const exponent = Math.floor(Math.log2(size)) - 7;
  const mantissa = (size >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function fromMulaw(bytes: Buffer): Buffer {
  const pcm = Buffer.alloc(bytes.length * 2);
  for (const [at, byte] of bytes.entries()) pcm.writeInt16LE(DECODED[byte] ?? 0, at * 2);
  return pcm;
}

export function toMulaw(pcm: Buffer): Buffer {
  const bytes = Buffer.alloc(Math.floor(pcm.length / 2));
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = encode(pcm.readInt16LE(at * 2));
  return bytes;
}
