import { describe, expect, it } from 'vitest';
import { fromLocal, isTimezone, timezones, toLocal } from '../src/index.ts';

describe('times at the event', () => {
  it.each([
    ['2027-03-01T09:00', 'Asia/Kolkata', '2027-03-01T03:30:00.000Z'],
    ['2027-03-01T00:30', 'Asia/Kolkata', '2027-02-28T19:00:00.000Z'],
    ['2027-03-13T09:00', 'America/New_York', '2027-03-13T14:00:00.000Z'],
    // One day later the clocks have gone forward
    ['2027-03-14T09:00', 'America/New_York', '2027-03-14T13:00:00.000Z'],
    ['2027-03-14T01:59', 'America/New_York', '2027-03-14T06:59:00.000Z'],
    ['2027-03-14T03:00', 'America/New_York', '2027-03-14T07:00:00.000Z'],
    ['2027-01-15T12:15', 'Asia/Kathmandu', '2027-01-15T06:30:00.000Z'],
  ])('%s in %s is %s, and back', (local, zone, iso) => {
    expect(fromLocal(local, zone)).toBe(iso);
    expect(toLocal(iso, zone)).toBe(local);
  });

  it.each([
    ['the hour that is skipped in spring', '2027-03-14T02:30', 'America/New_York'],
    ['a day that does not exist', '2027-02-30T09:00', 'Asia/Kolkata'],
    ['an empty field', '', 'Asia/Kolkata'],
  ])('refuses %s', (_label, local, zone) => {
    expect(fromLocal(local, zone)).toBeNull();
  });
});

it('knows India by its name of today, and accepts the old one', () => {
  expect(timezones()).toContain('Asia/Kolkata');
  expect(timezones()).not.toContain('Asia/Calcutta');
  expect(isTimezone('Asia/Kolkata')).toBe(true);
  expect(isTimezone('Asia/Calcutta')).toBe(true);
  expect(timezones().every(isTimezone)).toBe(true);
});
