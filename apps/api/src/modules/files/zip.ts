import { inflateRawSync } from 'node:zlib';

/** What is wrong with a file, in words for the person who sent it. */
export class BadFileError extends Error {
  override name = 'BadFileError';
}

const MAX_ENTRIES = 2000;
/** A 10 MB file of real data does not grow beyond this. One that was made to do harm does. */
const MAX_UNPACKED = 100 * 1024 * 1024;
const TOO_BIG = 'This file becomes far too large when it is unpacked.';
const DAMAGED = 'This file is damaged. Save it again and try once more.';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;

type Entry = { name: string; method: number; packed: number; offset: number };

function findEnd(zip: Buffer): number {
  // The end record is the last thing, before a comment of at most 65535 bytes
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 65_557); at -= 1) {
    if (zip.readUInt32LE(at) === END) return at;
  }
  throw new BadFileError(DAMAGED);
}

/**
 * Opens a zip file without trusting it. The sizes that it claims are not used: unpacking stops as soon
 * as all parts together are too large.
 */
export class SafeZip {
  readonly #zip: Buffer;
  readonly #entries = new Map<string, Entry>();
  #left = MAX_UNPACKED;

  constructor(zip: Buffer) {
    this.#zip = zip;
    try {
      const end = findEnd(zip);
      const count = zip.readUInt16LE(end + 10);
      if (count > MAX_ENTRIES) throw new BadFileError(TOO_BIG);
      let at = zip.readUInt32LE(end + 16);
      for (let n = 0; n < count; n += 1) {
        if (zip.readUInt32LE(at) !== ENTRY) throw new BadFileError(DAMAGED);
        const nameLength = zip.readUInt16LE(at + 28);
        const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
        this.#entries.set(name, {
          name,
          method: zip.readUInt16LE(at + 10),
          packed: zip.readUInt32LE(at + 20),
          offset: zip.readUInt32LE(at + 42),
        });
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      }
    } catch (error) {
      // Reading behind the end of the file
      if (error instanceof RangeError) throw new BadFileError(DAMAGED);
      throw error;
    }
  }

  get names(): string[] {
    return [...this.#entries.keys()];
  }

  /** null when there is no such part. */
  read(name: string): Buffer | null {
    const entry = this.#entries.get(name);
    if (!entry) return null;
    try {
      const { method, packed, offset } = entry;
      if (this.#zip.readUInt32LE(offset) !== LOCAL) throw new BadFileError(DAMAGED);
      const start =
        offset + 30 + this.#zip.readUInt16LE(offset + 26) + this.#zip.readUInt16LE(offset + 28);
      const data = this.#zip.subarray(start, start + packed);
      if (method !== 0 && method !== 8) throw new BadFileError(DAMAGED);
      const content = method === 0 ? data : inflateRawSync(data, { maxOutputLength: this.#left });
      if (content.length > this.#left) throw new BadFileError(TOO_BIG);
      this.#left -= content.length;
      return content;
    } catch (error) {
      if (error instanceof BadFileError) throw error;
      const { code } = error as { code?: string };
      throw new BadFileError(code === 'ERR_BUFFER_TOO_LARGE' ? TOO_BIG : DAMAGED);
    }
  }
}
