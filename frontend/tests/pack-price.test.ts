/** The pack price ⇄ price per base unit conversion, in the person's
 *  locale and the household's currency (moved from `fiche.test.ts`). */
import { describe, expect, it } from 'vitest';
import { basePriceFromInput, packPriceText, positiveFromInput } from '../src/pack-price';
import { currencySymbol } from '../src/money';

const FR = { locale: 'fr', currency: 'EUR' };
const EN = { locale: 'en', currency: 'USD' };
const DE = { locale: 'de', currency: 'EUR' };
const JA = { locale: 'ja', currency: 'JPY' };

describe('pack price, typed and shown', () => {
  it('a 2.50 pack of 500 g is 0.005 per gram, never 2.50 per gram', () => {
    expect(basePriceFromInput('2,50', 'g', 500, 'fr')).toBeCloseTo(0.005);
    expect(basePriceFromInput('2.50', 'g', 500, 'fr')).toBeCloseTo(0.005);
  });

  it('per piece, the pack price IS the price per base unit, whatever weight is printed', () => {
    expect(basePriceFromInput('2,50', 'piece', null, 'fr')).toBe(2.5);
    expect(basePriceFromInput('2,50', 'piece', 500, 'fr')).toBe(2.5);
  });

  it('never guesses a divisor: no weight or no unit gives no price', () => {
    expect(basePriceFromInput('2,50', 'g', null, 'fr')).toBeNull();
    expect(basePriceFromInput('2,50', 'ml', null, 'fr')).toBeNull();
    expect(basePriceFromInput('2,50', null, 500, 'fr')).toBeNull();
  });

  it('refuses an empty input and text that is not a number, rather than reading a prefix', () => {
    expect(basePriceFromInput('', 'g', 500, 'fr')).toBeNull();
    expect(basePriceFromInput('abc', 'g', 500, 'fr')).toBeNull();
    // parseFloat would read 2: a price typed with a word after it is not 2.
    expect(basePriceFromInput('2 euros', 'piece', null, 'fr')).toBeNull();
    expect(positiveFromInput('500 g', 'fr')).toBeNull();
    expect(positiveFromInput('500', 'fr')).toBe(500);
    expect(positiveFromInput('0', 'fr')).toBeNull();
  });

  it('shows the pack price in the person locale, with the currency decimals', () => {
    expect(packPriceText(0.005, 'g', 500, FR)).toBe('2,50');
    expect(packPriceText(0.005, 'g', 500, EN)).toBe('2.50');
    expect(packPriceText(0.005, 'g', 500, DE)).toBe('2,50');
    // The yen has no minor unit.
    expect(packPriceText(0.6, 'g', 500, JA)).toBe('300');
    expect(packPriceText(2.5, 'piece', null, EN)).toBe('2.50');
  });

  it('never groups thousands: what is shown must read back as typed', () => {
    expect(packPriceText(1234.5, 'piece', null, EN)).toBe('1234.50');
    for (const money of [FR, EN, DE, JA]) {
      const shown = packPriceText(1.2345, 'g', 1000, money);
      expect(basePriceFromInput(shown, 'g', 1000, money.locale)! * 1000)
        .toBeCloseTo(Number(shown.replace(',', '.')));
    }
  });

  it('shows nothing with no price, or for a weighed product with no weight', () => {
    expect(packPriceText(null, 'g', 500, FR)).toBe('');
    expect(packPriceText(0.005, 'g', null, FR)).toBe('');
  });
});

describe('currency symbol', () => {
  it('comes from the household currency, in the person locale', () => {
    expect(currencySymbol(FR)).toBe('€');
    expect(currencySymbol(EN)).toBe('$');
    expect(currencySymbol({ locale: 'en', currency: 'GBP' })).toBe('£');
    expect(currencySymbol(JA)).toMatch(/[¥￥]/);
  });
});
