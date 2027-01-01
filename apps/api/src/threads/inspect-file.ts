import { parentPort, workerData } from 'node:worker_threads';
import type { FileType } from '@elswarm/shared';
import { inspect } from '../modules/files/inspect.ts';
import { BadFileError } from '../modules/files/zip.ts';

const { type, content } = workerData as { type: FileType; content: Uint8Array };
let problem: string | null = null;
try {
  inspect(type, Buffer.from(content));
} catch (error) {
  if (!(error instanceof BadFileError)) throw error;
  problem = error.message;
}
parentPort?.postMessage({ problem });
