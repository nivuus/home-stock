/** The catalogue's data: a product row, the edit draft and the pure rules
 *  that turn a draft into the `fields` of `home_stock/product/update`.
 *  Nothing here renders or touches the network. */
import { formatNumberForInput, parseNumber } from '../nombres';
import { matchesSearch } from '../fold';
import type { UniteBase } from './fiche-model';

export type Rayon = { id: number; name: string; position: number };

/** One row of the `product` table, as `home_stock/products/list` and
 *  `home_stock/product/get` return it (`SELECT *`): no field renamed. */
export type Produit = {
  id: number;
  name: string;
  base_unit: UniteBase;
  category_id: number | null;
  aisle_id: number | null;
  edible: number;
  default_location_id: number | null;
  min_quantity: number | null;
  days_after_opening: number | null;
  default_shelf_life_days: number | null;
  reference_kcal: number | null;
  manual_portion: number | null;
  active: number;
  external_ref: string | null;
};

/** The only column names this screen may send to
 *  `home_stock/product/update`: a static safety net, checked by the test
 *  directly rather than inferred from a CSS class naming habit. `base_unit`
 *  and `category_id` are left out on purpose (see `catalogue.ts`). */
export const CHAMPS_CATALOGUE_MODIFIABLES = [
  'name', 'aisle_id', 'default_location_id', 'min_quantity', 'default_shelf_life_days',
  'manual_portion',
] as const;

/** The only fields this screen offers to edit. An empty entry means "none"
 *  (`null`) for an id, never an empty string the server would refuse for a
 *  numeric field. */
export type Brouillon = {
  name: string;
  aisle_id: string;
  default_location_id: string;
  min_quantity: string;
  default_shelf_life_days: string;
  manual_portion: string;
};

/** The numbers are written the locale's way, so the form reads them back
 *  unchanged when they are left alone. */
export function draftFrom(produit: Produit, locale: string | undefined): Brouillon {
  const number = (value: number | null): string =>
    value !== null ? formatNumberForInput(value, locale) : '';
  return {
    name: produit.name,
    aisle_id: produit.aisle_id !== null ? String(produit.aisle_id) : '',
    default_location_id: produit.default_location_id !== null ? String(produit.default_location_id) : '',
    min_quantity: number(produit.min_quantity),
    default_shelf_life_days: number(produit.default_shelf_life_days),
    manual_portion: number(produit.manual_portion),
  };
}

function idOuNull(saisie: string): number | null {
  const s = saisie.trim();
  return s === '' ? null : Number(s);
}

const LIBELLE_CHAMP_NUMERIQUE = {
  min_quantity: 'Seuil de réapprovisionnement',
  default_shelf_life_days: 'Durée de conservation',
  manual_portion: 'Ma portion',
} as const;

function appliquerChampNumerique(
  cle: keyof typeof LIBELLE_CHAMP_NUMERIQUE, brouillon: Brouillon, produit: Produit,
  champs: Record<string, unknown>, locale: string | undefined,
): string | null {
  const parsed = parseNumber(brouillon[cle], locale);
  if (!parsed.ok) {
    return `${LIBELLE_CHAMP_NUMERIQUE[cle]} : nombre invalide (« ${brouillon[cle]} »).`;
  }
  if (parsed.value !== produit[cle]) champs[cle] = parsed.value;
  return null;
}

export type ChangedFieldsResult =
  | { ok: true; champs: Record<string, unknown> }
  | { ok: false; error: string };

/** What `home_stock/product/update` must receive in `fields`: only the
 *  fields that really changed, never all of them, so an unchanged value is
 *  never rewritten. `{ok: false}` as soon as a numeric field does not read
 *  as a number: the caller must then refuse the whole edit rather than send
 *  part of it with a field erased by mistake. */
export function changedFields(brouillon: Brouillon, produit: Produit,
                              locale: string | undefined): ChangedFieldsResult {
  const champs: Record<string, unknown> = {};
  const nom = brouillon.name.trim();
  if (nom && nom !== produit.name) champs.name = nom;

  if (idOuNull(brouillon.aisle_id) !== produit.aisle_id) champs.aisle_id = idOuNull(brouillon.aisle_id);
  if (idOuNull(brouillon.default_location_id) !== produit.default_location_id) {
    champs.default_location_id = idOuNull(brouillon.default_location_id);
  }

  const thresholdError = appliquerChampNumerique('min_quantity', brouillon, produit, champs, locale);
  if (thresholdError) return { ok: false, error: thresholdError };
  const shelfLifeError = appliquerChampNumerique('default_shelf_life_days', brouillon, produit, champs, locale);
  if (shelfLifeError) return { ok: false, error: shelfLifeError };
  // Emptying the field gives the product back to the learnt median:
  // `parseNumber` returns `null` for an empty entry, and `null !== 45`
  // therefore goes out as an erasure.
  const portionError = appliquerChampNumerique('manual_portion', brouillon, produit, champs, locale);
  if (portionError) return { ok: false, error: portionError };

  return { ok: true, champs };
}

/** Filters by product or aisle name with the server's folding (`fold.ts`) —
 *  one linear pass, the list stays a few hundred rows long. */
export function filterProducts(products: Produit[], search: string, aisleName: (id: number | null) => string): Produit[] {
  if (!search.trim()) return products;
  return products.filter((p) => matchesSearch(p.name, search) || matchesSearch(aisleName(p.aisle_id), search));
}
