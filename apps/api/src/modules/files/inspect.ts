import type { FileType } from '@elswarm/shared';
import { BadFileError, SafeZip } from './zip.ts';

const startsWith = (content: Buffer, ...bytes: number[]) =>
  bytes.every((byte, n) => content[n] === byte);

/** What the first bytes say, whatever the name says. Plain text has no such sign. */
function signOf(content: Buffer): string | null {
  const signs: [string, boolean][] = [
    ['a program', startsWith(content, 0x4d, 0x5a)],
    ['a program', startsWith(content, 0x7f, 0x45, 0x4c, 0x46)],
    ['a program', startsWith(content, 0xcf, 0xfa, 0xed, 0xfe)],
    ['a zip file', startsWith(content, 0x50, 0x4b, 0x03, 0x04)],
    ['a PDF file', startsWith(content, 0x25, 0x50, 0x44, 0x46, 0x2d)],
    ['an old Office file', startsWith(content, 0xd0, 0xcf, 0x11, 0xe0)],
    ['a PNG picture', startsWith(content, 0x89, 0x50, 0x4e, 0x47)],
    ['a JPEG picture', startsWith(content, 0xff, 0xd8, 0xff)],
  ];
  return signs.find(([, fits]) => fits)?.[0] ?? null;
}

/** The text of a file. Refuses what cannot be read for certain: names would end up as nonsense. */
export function textOf(content: Buffer): string {
  const isUtf16 = startsWith(content, 0xff, 0xfe);
  try {
    const text = new TextDecoder(isUtf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(content);
    if (!text.includes('\0')) return text;
  } catch {
    // Reported below, like the other case
  }
  throw new BadFileError(
    'The letters in this file cannot be read. In Excel, save it as “CSV UTF-8”.',
  );
}

/** Opens an Excel file and makes sure that it is one. */
export function openWorkbook(content: Buffer): SafeZip {
  const zip = new SafeZip(content);
  if (!zip.names.includes('xl/workbook.xml')) {
    throw new BadFileError('This is a zip file, not an Excel file.');
  }
  if (zip.names.some((name) => name.endsWith('vbaProject.bin'))) {
    throw new BadFileError('This Excel file has macros. Save it as .xlsx without them.');
  }
  return zip;
}

/** Throws a BadFileError when the content is not what the name promises. */
export function inspect(type: FileType, content: Buffer): void {
  const sign = signOf(content);
  const wrong = (kind: string) =>
    new BadFileError(`This is not ${kind}${sign ? `, but ${sign}` : ''}.`);
  switch (type) {
    case 'csv':
      if (sign) throw wrong('a CSV file');
      textOf(content);
      return;
    case 'pdf':
      if (sign !== 'a PDF file') throw wrong('a PDF file');
      return;
    case 'jpg':
      if (sign !== 'a JPEG picture') throw wrong('a JPEG picture');
      return;
    case 'png':
      if (sign !== 'a PNG picture') throw wrong('a PNG picture');
      return;
    case 'xlsx': {
      if (sign !== 'a zip file') throw wrong('an Excel file');
      const zip = openWorkbook(content);
      // All of it, to find out how large it really is
      for (const name of zip.names) zip.read(name);
    }
  }
}
