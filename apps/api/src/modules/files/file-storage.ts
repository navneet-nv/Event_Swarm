import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import mongoose from 'mongoose';
import { AppError, badRequest } from '../../lib/errors.ts';

export const tooLarge = () =>
  new AppError({
    status: 413,
    code: 'too-large',
    title: 'Too large',
    detail: 'This file is larger than it was announced, so we stopped reading it.',
  });

export const incomplete = () => badRequest('Only a part of the file arrived. Send it again.');

/** Where the content of files is. Keys are random and say nothing about the file. */
export type FileStorage = {
  /** Stops at the first byte over the limit, and then keeps nothing. */
  put(content: Readable, maxBytes: number): Promise<{ key: string; size: number }>;
  get(key: string): Promise<Buffer>;
  stream(key: string): Readable;
  remove(key: string): Promise<void>;
};

/**
 * In MongoDB, next to everything else: private, in the same backup, and no further account to look
 * after. When files grow beyond what the database should hold, an S3 bucket can take this place.
 */
export function createDatabaseStorage(): FileStorage {
  // Asked for on each use: the connection does not exist yet when the app is built
  const bucket = () => {
    const { db } = mongoose.connection;
    if (!db) throw new Error('There is no connection to MongoDB');
    return new mongoose.mongo.GridFSBucket(db, { bucketName: 'file_contents' });
  };
  return {
    async put(content, maxBytes) {
      const key = randomUUID();
      const target = bucket().openUploadStream(key);
      let size = 0;
      try {
        // Not a pipeline: that would hang up on the sender before we can say what is wrong
        for await (const part of content.iterator({ destroyOnReturn: false })) {
          const bytes = part as Buffer;
          size += bytes.length;
          if (size > maxBytes) throw tooLarge();
          if (!target.write(bytes)) await once(target, 'drain');
        }
        target.end();
        await finished(target);
        return { key, size };
      } catch (error) {
        await target.abort();
        if ((error as { code?: string }).code === 'ECONNRESET') throw incomplete();
        throw error;
      }
    },
    async get(key) {
      const parts: Buffer[] = [];
      for await (const part of bucket().openDownloadStreamByName(key)) parts.push(part as Buffer);
      return Buffer.concat(parts);
    },
    stream: (key) => bucket().openDownloadStreamByName(key),
    async remove(key) {
      for await (const { _id } of bucket().find({ filename: key })) await bucket().delete(_id);
    },
  };
}
