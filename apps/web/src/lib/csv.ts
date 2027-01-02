/** What a phone number or an amount may look like. It starts like a formula but cannot be one. */
const HARMLESS = /^[+-]?[\d\s().,-]+$/;

/** Excel would run a cell that starts with one of these signs as a formula. */
function safe(cell: string): string {
  return /^[=+\-@\t\r]/.test(cell) && !HARMLESS.test(cell) ? `'${cell}` : cell;
}

/** With the sign at the start that tells Excel that it is UTF-8, so Hindi names stay readable. */
export function toCsv(rows: string[][]): string {
  const lines = rows.map((row) =>
    row.map((cell) => `"${safe(cell).replaceAll('"', '""')}"`).join(','),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function download(name: string, text: string, type = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
