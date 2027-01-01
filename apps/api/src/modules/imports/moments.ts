const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const two = (number: number) => String(number).padStart(2, '0');
function toDay(year: number, month: number, day: number): string | null {
  const text = `${year}-${two(month)}-${two(day)}`;
  const date = new Date(`${text}T00:00Z`);
  // JavaScript turns the 31st of April into the 1st of May
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : null;
}
const addDays = (day: string, count: number) =>
  new Date(Date.parse(day) + count * 86_400_000).toISOString().slice(0, 10);

/**
 * Reads a day as people write it: 2027-03-01, 1/3/2027, 1 March 2027, March 1, 2027 or Day 1.
 * null when it is not certain. A wrong guess would put a session on a wrong day.
 */
export function readDay(
  text: string,
  { firstDay, isDayFirst }: { firstDay: string; isDayFirst: boolean },
): string | null {
  const clean = text.trim();
  const number = /^day\s*(\d{1,2})$/i.exec(clean);
  if (number) return Number(number[1]) > 0 ? addDays(firstDay, Number(number[1]) - 1) : null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(clean);
  if (iso) return toDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const digits = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(clean);
  if (digits) {
    const [a, b, year] = [Number(digits[1]), Number(digits[2]), Number(digits[3])];
    return isDayFirst ? toDay(year, b, a) : toDay(year, a, b);
  }
  const named =
    /^(?:[a-z]+,?\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(clean) ??
    /^(?:[a-z]+,?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(clean);
  if (!named) return null;
  const [, first = '', second = '', year] = named;
  const [day, name] = /^\d/.test(first) ? [first, second] : [second, first];
  return toDay(Number(year), MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1, Number(day));
}

/** Reads 9:00, 09.00, 9 AM, 9:30 pm, 21:00 or "2027-03-01 09:00" as "09:00". */
export function readTime(text: string): string | null {
  const clean = text.trim().replace(/^\d{4}-\d{2}-\d{2}[T ]/, '');
  const found = /^(\d{1,2})(?:[:.](\d{2})(?::\d{2})?)?\s*([ap])?\.?(?:m\.?)?$/i.exec(clean);
  if (!found) return null;
  const [, hours = '', minutes, half] = found;
  // "9" alone may be anything
  if (!minutes && !half) return null;
  let hour = Number(hours);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
  }
  return hour < 24 && Number(minutes ?? 0) < 60 ? `${two(hour)}:${minutes ?? '00'}` : null;
}
