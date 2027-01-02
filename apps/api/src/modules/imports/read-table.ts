import type { FileType } from '@elswarm/shared';
import { BadFileError } from '../files/zip.ts';
import { readCsv } from './csv.ts';
import { readXlsx } from './xlsx.ts';

export const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;
const MAX_CELL = 2000;

export type Table = { header: string[]; rows: string[][] };

/** A cell as somebody would type it: without the spaces around it and without hidden characters. */
const clean = (cell: string) => cell.replace(/(?![\t\n\r])\p{Cc}/gu, '').trim();

/** The first row with something in it has the names of the columns. Empty rows do not count. */
export function readTable(type: FileType, content: Buffer): Table {
  if (type !== 'csv' && type !== 'xlsx') {
    throw new BadFileError('A PDF or a picture has no columns. Use CSV or Excel.');
  }
  const raw = type === 'csv' ? readCsv(content) : readXlsx(content, MAX_COLUMNS + 1);
  const filled = raw.map((row) => row.map(clean)).filter((row) => row.some((cell) => cell !== ''));
  const [header, ...rows] = filled;
  if (!header || rows.length === 0) {
    throw new BadFileError('There are no rows below the names of the columns.');
  }
  if (rows.length > MAX_ROWS) {
    throw new BadFileError(`This file has more than ${MAX_ROWS.toLocaleString('en-US')} rows.`);
  }
  while (header.at(-1) === '') header.pop();
  if (header.length > MAX_COLUMNS) {
    throw new BadFileError(`This file has more than ${MAX_COLUMNS} columns.`);
  }
  if (rows.some((row) => row.some((cell) => cell.length > MAX_CELL))) {
    throw new BadFileError(`A cell has more than ${MAX_CELL} letters. Is a quote missing?`);
  }
  return {
    header: header.map((name, n) => name || `Column ${n + 1}`),
    rows: rows.map((row) => header.map((_name, n) => row[n] ?? '')),
  };
}
