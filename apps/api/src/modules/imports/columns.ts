import { IMPORT_FIELDS, type ImportKind } from '@elswarm/shared';
import { badRequest } from '../../lib/errors.ts';

/** How people call these columns, in English and Hindi. */
const NAMES: Record<string, RegExp> = {
  name: /^(full |participant |attendee |student |guest )?name$|^naam$|^नाम$|^participant$|^attendee$/i,
  email: /e-?mail|ईमेल/i,
  phone: /phone|mobile|whats ?app|contact (no|number)|फ़?फ?ोन|मोबाइल/i,
  title: /title|^session( name)?$|topic|activity|^event$/i,
  day: /^(day|date)|\bdate$|दिन|तारीख/i,
  start: /start|^from$|begins?$/i,
  end: /\bend|^to$|^until$|finish/i,
  room: /room|hall|venue|location|place|stage/i,
  people: /speaker|presenter|^host|^by$/i,
  audience: /audience|^for( whom)?$|participants$/i,
};

/** A first guess. A person looks at it before anything happens with it. */
export function suggestColumns(
  kind: ImportKind,
  header: string[],
  examples: string[][],
): Record<string, number> {
  const found: Record<string, number> = {};
  const taken = new Set<number>();
  const take = (field: string, column: number) => {
    if (column < 0 || taken.has(column)) return;
    found[field] = column;
    taken.add(column);
  };
  for (const { name } of IMPORT_FIELDS[kind]) {
    take(
      name,
      header.findIndex((title, column) => !taken.has(column) && NAMES[name]?.test(title.trim())),
    );
  }
  if (kind === 'people' && found['email'] === undefined) {
    const looksLikeEmail = (column: number) =>
      examples.length > 0 && examples.every((row) => /^\S+@\S+\.\S+$/.test(row[column] ?? ''));
    take(
      'email',
      header.findIndex((_title, column) => looksLikeEmail(column)),
    );
  }
  return found;
}

/** Throws when something needed is missing, or a column would be used twice. */
export function requireColumns(
  kind: ImportKind,
  header: string[],
  columns: Record<string, number>,
): void {
  const fields = IMPORT_FIELDS[kind];
  const known = new Set<string>(fields.map(({ name }) => name));
  const entries = Object.entries(columns);
  if (entries.some(([name, column]) => !known.has(name) || column >= header.length)) {
    throw badRequest('One of these columns does not exist.');
  }
  if (new Set(Object.values(columns)).size < entries.length) {
    throw badRequest('A column can only be used once.');
  }
  const missing = fields.find(({ name, isNeeded }) => isNeeded && columns[name] === undefined);
  if (missing) throw badRequest(`Choose the column for “${missing.label}”.`);
}
