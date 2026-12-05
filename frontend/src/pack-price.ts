/** The price typed for a pack, and the price per base unit the house
 *  records, both ways. Pure: shared by the item sheet and the cart.
 *
 *  Per piece, the pack price IS the price per base unit. By weight or
 *  volume, the pack's weight is the divisor; without it no conversion is
 *  possible, and an empty field beats a wrong figure. A divisor is never
 *  guessed. */
import type { BaseUnit } from './stock-groupes';

/** The pack price to show for a price per base unit; empty when unknown. */
export function packPriceText(perBase: number | null | undefined,
                              unit: BaseUnit | null, weight: number | null): string {
  if (perBase === null || perBase === undefined) return '';
  if (unit === 'piece') return perBase.toFixed(2).replace('.', ',');
  if (unit === 'g' || unit === 'ml') {
    if (weight === null || weight <= 0) return '';
    return (perBase * weight).toFixed(2).replace('.', ',');
  }
  return '';
}

/** What was typed for the pack, as a price per base unit. `null` when the
 *  input is not a number, or when converting would mean guessing a divisor
 *  (unknown unit, or no weight for a weighed product). */
export function basePriceFromInput(input: string, unit: BaseUnit | null,
                                   weight: number | null): number | null {
  const value = Number.parseFloat(input.trim().replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  if (unit === 'piece') return value;
  if (unit === 'g' || unit === 'ml') {
    if (weight === null || weight <= 0) return null;
    return value / weight;
  }
  return null;
}

/** A strictly positive number typed with a comma or a point, else `null`. */
export function positiveFromInput(input: string): number | null {
  const value = Number.parseFloat(input.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}
