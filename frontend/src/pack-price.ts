/** The price typed for a pack, and the price per base unit the house
 *  records, both ways. Pure: shared by the item sheet and the cart.
 *
 *  Per piece, the pack price IS the price per base unit. By weight or
 *  volume, the pack's weight is the divisor; without it no conversion is
 *  possible, and an empty field beats a wrong figure. A divisor is never
 *  guessed.
 *
 *  Shown in the person's locale with the currency's decimals
 *  (`formatAmountForInput`); read back with `analyserNombre`, which takes a
 *  decimal comma or point and refuses anything else. */
import type { BaseUnit } from './stock-groupes';
import { formatAmountForInput, type MoneyFormat } from './money';
import { analyserNombre } from './nombres'; // policy: allow-fr (existing name)

/** The pack price to show for a price per base unit; empty when unknown. */
export function packPriceText(perBase: number | null | undefined, unit: BaseUnit | null,
                              weight: number | null, money: MoneyFormat): string {
  if (perBase === null || perBase === undefined) return '';
  if (unit === 'piece') return formatAmountForInput(perBase, money);
  if (unit === 'g' || unit === 'ml') {
    if (weight === null || weight <= 0) return '';
    return formatAmountForInput(perBase * weight, money);
  }
  return '';
}

/** A number typed by hand, or `null` when empty or not a number. */
function typedNumber(input: string): number | null {
  const read = analyserNombre(input); // policy: allow-fr
  return read.ok ? read.valeur : null; // policy: allow-fr (existing field)
}

/** What was typed for the pack, as a price per base unit. `null` when the
 *  input is not a number, or when converting would mean guessing a divisor
 *  (unknown unit, or no weight for a weighed product). */
export function basePriceFromInput(input: string, unit: BaseUnit | null,
                                   weight: number | null): number | null {
  const value = typedNumber(input);
  if (value === null) return null;
  if (unit === 'piece') return value;
  if (unit === 'g' || unit === 'ml') {
    if (weight === null || weight <= 0) return null;
    return value / weight;
  }
  return null;
}

/** A strictly positive number typed with a comma or a point, else `null`. */
export function positiveFromInput(input: string): number | null {
  const value = typedNumber(input);
  return value !== null && value > 0 ? value : null;
}
