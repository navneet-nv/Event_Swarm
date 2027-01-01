import { expect, it } from 'vitest';
import { readDay, readTime } from '../src/modules/imports/moments.ts';

const day = (text: string, isDayFirst = true) =>
  readDay(text, { firstDay: '2027-02-28', isDayFirst });

it.each([
  ['2027-03-01', '2027-03-01'],
  ['2027-3-1', '2027-03-01'],
  ['2027-03-01 09:30', '2027-03-01'],
  ['1/3/2027', '2027-03-01'],
  ['01.03.2027', '2027-03-01'],
  ['1 March 2027', '2027-03-01'],
  ['Mon, 1st Mar 2027', '2027-03-01'],
  ['March 1, 2027', '2027-03-01'],
  ['Day 1', '2027-02-28'],
  ['day 2', '2027-03-01'],
])('reads the day %s', (text, expected) => {
  expect(day(text)).toBe(expected);
});

it('reads 3/1/2027 the way the person says', () => {
  expect(day('3/1/2027', false)).toBe('2027-03-01');
  expect(day('3/1/2027', true)).toBe('2027-01-03');
  // It would have to be month 13
  expect(day('13/1/2027', false)).toBeNull();
});

it.each(['', 'soon', 'Monday', '31/4/2027', '29/2/2027', '1/3/27', '1 Foo 2027', 'Day 0', '45000'])(
  'does not guess for the day “%s”',
  (text) => {
    expect(day(text)).toBeNull();
  },
);

it.each([
  ['9:00', '09:00'],
  ['09.30', '09:30'],
  ['21:00:00', '21:00'],
  ['9 am', '09:00'],
  ['9:15 P.M.', '21:15'],
  ['12am', '00:00'],
  ['12:30 pm', '12:30'],
  ['2027-03-01 09:30', '09:30'],
])('reads the time %s', (text, expected) => {
  expect(readTime(text)).toBe(expected);
});

it.each(['', '9', '24:00', '9:60', '13 pm', '0 am', 'noon', '0.375'])(
  'does not guess for the time “%s”',
  (text) => {
    expect(readTime(text)).toBeNull();
  },
);
