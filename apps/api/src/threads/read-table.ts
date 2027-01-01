import { parentPort, workerData } from 'node:worker_threads';
import type { FileType } from '@elswarm/shared';
import { BadFileError } from '../modules/files/zip.ts';
import { readTable, type Table } from '../modules/imports/read-table.ts';

const { type, content } = workerData as { type: FileType; content: Uint8Array };
let answer: { table: Table } | { problem: string };
try {
  answer = { table: readTable(type, Buffer.from(content)) };
} catch (error) {
  if (!(error instanceof BadFileError)) throw error;
  answer = { problem: error.message };
}
parentPort?.postMessage(answer);
