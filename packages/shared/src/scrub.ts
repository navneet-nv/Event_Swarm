/** \p{M} are the signs above and below letters, which Hindi cannot do without. */
const EMAIL = /[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu;
/** Nine digits or more, with the signs that people write between them, but not a date with a time. */
const PHONE = /(?<![\w-])(?!\d{4}-\d{2}-\d{2}\b)\+?\(?\d(?:[\s().-]{0,2}\d){8,14}(?![\w-])/g;
const ADDRESS_WITH_KEY = /\b([a-z][a-z+]*:\/\/)[^\s/@]*:[^\s/@]*@/gi;
const KEYS = /\b(?:el[sdj]_[0-9a-f]{24}_[\w-]+|sk-[\w-]{8,}|sk_[\w-]{8,}|Bearer\s+[\w.-]{8,})/g;
/** The value in "dup key: { email: "x" }" is what somebody typed. */
const DUPLICATE = /(dup key: )\{[^}]*\}/g;

/** Takes personal data and secrets out of a text that leaves for a log or for somebody else. */
export const scrub = (text: string): string =>
  text
    .replace(ADDRESS_WITH_KEY, '$1[secret]@')
    .replace(KEYS, '[secret]')
    .replace(DUPLICATE, '$1[value]')
    .replace(EMAIL, '[email]')
    .replace(PHONE, '[phone]');

/**
 * What an error report may take along: nothing that came from a person. The service for error reports
 * collects all of this unless it is told not to.
 */
export const COLLECTS_NOTHING = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

const scrubAll = (value: unknown): unknown => {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return value.map(scrubAll);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, scrubAll(inner)]));
};
const LEFT_OUT = ['user', 'request', 'server_name', 'breadcrumbs', 'extra'];

/** The last look at a report before it leaves: only where the error is, and no personal data in it. */
export function scrubReport<Report extends object>(report: Report): Report {
  const kept = Object.entries(report).filter(([name]) => !LEFT_OUT.includes(name));
  return scrubAll(Object.fromEntries(kept)) as Report;
}
