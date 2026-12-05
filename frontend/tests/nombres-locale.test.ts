import { describe, expect, it } from 'vitest';
import { formatNumber, parseNumber } from '../src/nombres';
import { formatAmountForInput } from '../src/money';

/** Numbers follow the Home Assistant locale, both ways: written as the
 *  person's language writes them, read back as they type them. */

const ok = (value: number | null) => ({ ok: true, value });
const refused = { ok: false };

describe('formatNumber, in the person’s locale', () => {
  it.each([
    ['fr', 1234.5, '1 234,5'],
    ['en', 1234.5, '1,234.5'],
    ['de', 1234.5, '1.234,5'],
    ['ja', 1234.5, '1,234.5'],
  ])('%s writes %s as %s', (locale, value, expected) => {
    // fr groups with U+202F: compared as written, not as a plain space.
    expect(formatNumber(value, locale).replace(/\s/g, ' ')).toBe(expected);
  });

  it('keeps at most two decimals, and no useless trailing zero', () => {
    expect(formatNumber(0.333333, 'fr')).toBe('0,33');
    expect(formatNumber(2, 'en')).toBe('2');
    expect(formatNumber(1.5, 'de')).toBe('1,5');
  });

  it('can leave the grouping out, for a value an input will read back', () => {
    expect(formatNumber(1234.5, 'de', { useGrouping: false })).toBe('1234,5');
  });
});

describe('parseNumber, in the person’s locale', () => {
  it('empty is an erased value, never 0', () => {
    expect(parseNumber('', 'fr')).toEqual(ok(null));
    expect(parseNumber('   ', 'en')).toEqual(ok(null));
  });

  it.each([
    ['fr', '1,5', 1.5], ['fr', '1.5', 1.5], ['fr', '1 500', 1500], ['fr', '1 500,25', 1500.25],
    ['fr', '-2,5', -2.5],
    ['en', '1.5', 1.5], ['en', '1,500', 1500], ['en', '1,500.25', 1500.25], ['en', '12', 12],
    ['de', '1,5', 1.5], ['de', '1.500', 1500], ['de', '1.500,25', 1500.25],
    ['ja', '1.5', 1.5], ['ja', '1,500', 1500],
  ])('%s reads %j as %s', (locale, text, value) => {
    expect(parseNumber(text, locale)).toEqual(ok(value));
  });

  it.each([
    // en and ja group with a comma: « 1,5 » is a malformed group, never 1.5
    // and never 15.
    ['en', '1,5'], ['ja', '1,5'], ['en', '1,50'],
    // de groups with a point: « 1.5 » is never read as 15.
    ['de', '1.5'],
    // Two decimal marks, letters, programmer notations.
    ['fr', '1,5,5'], ['fr', '7 jours'], ['en', 'abc'], ['en', '0x10'], ['fr', '1e3'],
    ['en', 'Infinity'], ['en', '1.2.3'],
  ])('%s refuses %j', (locale, text) => {
    expect(parseNumber(text, locale)).toEqual(refused);
  });

  it('reads the locale’s own digits', () => {
    expect(parseNumber('١٢٫٥', 'ar-EG')).toEqual(ok(12.5));
  });

  it.each(['fr', 'en', 'de', 'ja'])('%s reads back what it writes', (locale) => {
    for (const value of [0, 0.5, 2.25, 1234.5, 1000000]) {
      expect(parseNumber(formatNumber(value, locale), locale)).toEqual(ok(value));
      expect(parseNumber(formatNumber(value, locale, { useGrouping: false }), locale))
        .toEqual(ok(value));
    }
  });

  it.each([['fr', 'EUR'], ['en', 'USD'], ['de', 'EUR'], ['ja', 'JPY']])(
    '%s reads back an amount an input shows (%s)', (locale, currency) => {
      expect(parseNumber(formatAmountForInput(1234.5, { locale, currency }), locale))
        .toEqual(ok(currency === 'JPY' ? 1235 : 1234.5));
    });
});
