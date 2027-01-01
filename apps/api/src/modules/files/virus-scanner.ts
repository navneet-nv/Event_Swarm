import { connect } from 'node:net';

/** Answers with the name of what it found, or null for a clean file. Throws when it cannot tell. */
export type VirusScanner = (content: Buffer) => Promise<string | null>;

const TIMEOUT_MS = 60_000;
const PART = 64 * 1024;

/** Talks to clamd, the service of ClamAV. */
export function createClamScanner(address: { host: string; port: number }): VirusScanner {
  return async (content) => {
    const socket = connect(address);
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('ClamAV did not answer')));
    socket.write('zINSTREAM\0');
    for (let at = 0; at < content.length; at += PART) {
      const part = content.subarray(at, at + PART);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(part.length);
      socket.write(length);
      socket.write(part);
    }
    socket.write(Buffer.alloc(4)); // The end
    let answer = '';
    for await (const part of socket) answer += String(part);
    const [, result = ''] = /^stream: (.*)\0?$/.exec(answer.replace(/\0$/, '')) ?? [];
    if (result === 'OK') return null;
    if (result.endsWith(' FOUND')) return result.slice(0, -' FOUND'.length);
    throw new Error(`ClamAV said: ${answer.slice(0, 200)}`);
  };
}
