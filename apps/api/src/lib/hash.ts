import { createHash } from 'node:crypto';

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, inner]) => [name, sorted(inner)]),
  );
}

/** One text for one content, whatever order its fields come back in from the database. */
export const canonical = (value: unknown): string =>
  // Through JSON first, so that an ID or a date is the same before and after it was saved
  JSON.stringify(sorted(JSON.parse(JSON.stringify(value))));

export const hashOf = (value: unknown): string =>
  createHash('sha256').update(canonical(value)).digest('hex');
