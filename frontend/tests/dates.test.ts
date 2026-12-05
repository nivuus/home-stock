import { describe, expect, it } from 'vitest';
import { formatCivilDate, formatInstantDay, parseServerInstant } from '../src/dates';

describe('formatCivilDate: a day, never moved by a time zone', () => {
  it.each([
    ['fr', '24 août 2026'], ['en-US', 'Aug 24, 2026'], ['de', '24.08.2026'], ['ja', '2026/08/24'],
  ])('%s writes 2026-08-24 as %s', (locale, expected) => {
    expect(formatCivilDate('2026-08-24', locale)).toBe(expected);
  });

  it('returns what is not a civil date as it came', () => {
    expect(formatCivilDate('bientôt', 'fr')).toBe('bientôt');
  });
});

describe('parseServerInstant: naive means UTC', () => {
  it('reads a naive timestamp as UTC, and keeps an explicit offset', () => {
    expect(parseServerInstant('2026-12-04T23:30:00')!.toISOString()).toBe('2026-12-04T23:30:00.000Z');
    expect(parseServerInstant('2026-12-04 23:30:00')!.toISOString()).toBe('2026-12-04T23:30:00.000Z');
    expect(parseServerInstant('2026-12-04T23:30:00Z')!.toISOString()).toBe('2026-12-04T23:30:00.000Z');
    expect(parseServerInstant('2026-12-04T23:30:00+01:00')!.toISOString()).toBe('2026-12-04T22:30:00.000Z');
    expect(parseServerInstant('n’importe quoi')).toBeNull();
  });
});

describe('formatInstantDay: the day in the household’s time zone', () => {
  it('late evening UTC is the next day in Paris, the same day in New York', () => {
    expect(formatInstantDay('2026-12-04T23:30:00', 'fr', 'Europe/Paris')).toBe('5 déc. 2026');
    expect(formatInstantDay('2026-12-04T23:30:00', 'en-US', 'America/New_York')).toBe('Dec 4, 2026');
    expect(formatInstantDay('2026-12-04T23:30:00', 'ja', 'Asia/Tokyo')).toBe('2026/12/05');
  });
});
