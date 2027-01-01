import { openWorkbook } from '../files/inspect.ts';
import { BadFileError, type SafeZip } from '../files/zip.ts';

type Token =
  | { kind: 'open'; name: string; attributes: Map<string, string>; isEmpty: boolean }
  | { kind: 'close'; name: string }
  | { kind: 'text'; text: string };

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi,
    (all, hex?: string, number?: string, name = '') => {
      if (!hex && !number) return NAMED[name as string] ?? all;
      const code = hex ? Number.parseInt(hex, 16) : Number(number);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
// Some programs write <x:row> where others write <row>
const local = (name: string) => name.slice(name.indexOf(':') + 1);

/** Enough XML for what Excel writes. It knows no DOCTYPE, so nothing can be defined or fetched. */
function* tokens(xml: string): Generator<Token> {
  const pattern =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<([!?])[^>]*>|<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)/g;
  for (const [, cdata, special, slash, name, rest, isEmpty, text] of xml.matchAll(pattern)) {
    if (cdata !== undefined) yield { kind: 'text', text: cdata };
    else if (special) continue;
    else if (text !== undefined) yield { kind: 'text', text: decode(text) };
    else if (slash) yield { kind: 'close', name: local(name ?? '') };
    else {
      const attributes = new Map<string, string>();
      for (const [, key, double, single] of (rest ?? '').matchAll(
        /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      )) {
        attributes.set(local(key ?? ''), decode(double ?? single ?? ''));
      }
      yield { kind: 'open', name: local(name ?? ''), attributes, isEmpty: isEmpty === '/' };
    }
  }
}

const part = (zip: SafeZip, name: string) => zip.read(name)?.toString('utf8') ?? '';

/** Excel keeps every different text once. Cells only have its number. */
function sharedStrings(zip: SafeZip): string[] {
  const list: string[] = [];
  let text = '';
  let isText = false;
  let isReading = 0; // Inside <rPh>, which says how to pronounce Japanese names
  for (const token of tokens(part(zip, 'xl/sharedStrings.xml'))) {
    if (token.kind === 'text') {
      if (isText && isReading === 0) text += token.text;
    } else if (token.kind === 'open') {
      if (token.name === 'si' && token.isEmpty) list.push('');
      if (token.isEmpty) continue;
      if (token.name === 'rPh') isReading += 1;
      if (token.name === 't') isText = true;
    } else {
      if (token.name === 'rPh') isReading -= 1;
      if (token.name === 't') isText = false;
      if (token.name === 'si') {
        list.push(text);
        text = '';
      }
    }
  }
  return list;
}

/** For each style of a cell: is its number a date or a time? */
function dateStyles(zip: SafeZip): boolean[] {
  const custom = new Map<string, string>();
  const styles: boolean[] = [];
  let isCells = false;
  const isDate = (id: string) => {
    const number = Number(id);
    if ((number >= 14 && number <= 22) || (number >= 45 && number <= 47)) return true;
    // Without texts, colours and conditions, only the letters of a date are left
    const format = custom.get(id)?.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '') ?? '';
    return /[ymdhs]/i.test(format);
  };
  for (const token of tokens(part(zip, 'xl/styles.xml'))) {
    if (token.kind === 'text') continue;
    if (token.name === 'cellXfs') isCells = token.kind === 'open';
    if (token.kind !== 'open') continue;
    const { name, attributes } = token;
    if (name === 'numFmt') {
      custom.set(attributes.get('numFmtId') ?? '', attributes.get('formatCode') ?? '');
    }
    if (name === 'xf' && isCells) styles.push(isDate(attributes.get('numFmtId') ?? ''));
  }
  return styles;
}

const DAY_MS = 86_400_000;
/** 45000.375 is "2023-03-15 09:00". A whole number is a day, and less than one is a time. */
function dateText(value: number, is1904: boolean): string {
  // Rounded to a second, because 09:00 is saved as 0.37499999999
  const seconds = Math.round(value * 86_400);
  // Excel believes that 1900 was a leap year, which is why it counts from 30 December
  const start = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const [day = '', clock = ''] = new Date(start + seconds * 1000).toISOString().split('T');
  const time = clock.slice(0, 5);
  if (value < 1) return time;
  return seconds % (DAY_MS / 1000) === 0 ? day : `${day} ${time}`;
}

/** "C12" is column 2. */
function columnOf(reference: string): number {
  const letters = /^[A-Z]+/.exec(reference)?.[0] ?? '';
  return [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

/** The first sheet, as it is on the screen: what people see is what they expect to import. */
function firstSheet(zip: SafeZip): { name: string; is1904: boolean } {
  let id = '';
  let is1904 = false;
  for (const token of tokens(part(zip, 'xl/workbook.xml'))) {
    if (token.kind !== 'open') continue;
    if (token.name === 'workbookPr') {
      is1904 = ['1', 'true'].includes(token.attributes.get('date1904') ?? '');
    }
    if (
      token.name === 'sheet' &&
      !id &&
      (token.attributes.get('state') ?? 'visible') === 'visible'
    ) {
      id = token.attributes.get('id') ?? '';
    }
  }
  for (const token of tokens(part(zip, 'xl/_rels/workbook.xml.rels'))) {
    if (token.kind !== 'open' || token.attributes.get('Id') !== id) continue;
    const target = token.attributes.get('Target') ?? '';
    return { name: target.startsWith('/') ? target.slice(1) : `xl/${target}`, is1904 };
  }
  throw new BadFileError('This Excel file has no sheet that can be read.');
}

/** `maxColumns` keeps a cell in column XFD from making every row 16,384 cells long. */
export function readXlsx(content: Buffer, maxColumns: number): string[][] {
  const zip = openWorkbook(content);
  const strings = sharedStrings(zip);
  const styles = dateStyles(zip);
  const sheet = firstSheet(zip);
  const rows: string[][] = [];
  let row: string[] = [];
  let column = -1;
  let type = 'n';
  let style = 0;
  let text = '';
  let isValue = false;

  const valueOf = (): string => {
    if (type === 's') return strings[Number(text)] ?? '';
    if (type === 'b') return text === '1' ? 'TRUE' : 'FALSE';
    if (type !== 'n' || text === '') return type === 'e' ? '' : text;
    const number = Number(text);
    if (!Number.isFinite(number)) return text;
    if (styles[style]) return dateText(number, sheet.is1904);
    // A phone number may be saved as 9.87654321E9
    return Number.isInteger(number) ? number.toLocaleString('en-US', { useGrouping: false }) : text;
  };
  for (const token of tokens(part(zip, sheet.name))) {
    if (token.kind === 'text') {
      if (isValue) text += token.text;
    } else if (token.kind === 'open') {
      const { name, attributes, isEmpty } = token;
      if (name === 'row') {
        row = [];
        column = -1;
        if (isEmpty) rows.push(row);
      } else if (name === 'c') {
        const reference = attributes.get('r');
        column = reference ? columnOf(reference) : column + 1;
        type = attributes.get('t') ?? 'n';
        style = Number(attributes.get('s') ?? 0);
        text = '';
      } else if ((name === 'v' || name === 't') && !isEmpty) isValue = true;
    } else if (token.name === 'v' || token.name === 't') isValue = false;
    else if (token.name === 'c' && column >= 0 && column < maxColumns) {
      while (row.length < column) row.push('');
      row[column] = valueOf();
    } else if (token.name === 'row') rows.push(row);
  }
  return rows;
}
