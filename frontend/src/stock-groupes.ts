/** The Stock tab's pure part: which card a batch goes on, in what order, and
 *  the date pill it wears. No DOM, no clock: `today` is the household's civil
 *  date as the server gives it (`home_stock/stock/view_settings`), so the
 *  eat-soon card (`vite`) says exactly what the expiry sensors say, and a
 *  kitchen tablet whose own clock is off moves nothing.
 *
 *  The exported names `groupesStock`, `pastilleDate`, `Lot`, `LigneARanger`
 *  and the result fields are the plan's interface, kept verbatim.
 *
 *  Dates are civil days (`YYYY-MM-DD`). Every computation on them goes
 *  through UTC midnights, where no day is 23 or 25 hours long. */
import { foldText } from './fold';

export type BaseUnit = 'g' | 'ml' | 'piece';

/** One row of `home_stock/batches/list` (`repo.stock_rows`), the fields read here. */
export type Lot = {
  id: number;
  remaining: number;
  best_before: string | null;
  /** SQLite's 0/1. Only its truthiness is read. */
  best_before_estimated: number | boolean;
  product_id: number;
  product_name: string;
  base_unit: BaseUnit;
  location_id: number;
  location_name: string;
};

/** One row of `home_stock/locations/list`, the fields read here. */
export type StockLocation = { id: number; name: string; position: number };
/** A location as `home_stock/locations/list` returns it, kind included. */
export type Emplacement = StockLocation & { kind: string };

/** One row of `home_stock/session/unstored`, the fields read here. */
export type LigneARanger = {
  id: number;
  product_name: string;
  quantity: number;
  base_unit: BaseUnit;
  default_location_id: number | null;
  default_shelf_life_days: number | null;
};

export type LocationGroup = { locationId: number; emplacement: string; lots: Lot[] };

export type StockGroups = {
  aRanger: LigneARanger[];
  vite: Lot[];
  parEmplacement: LocationGroup[];
};

export type PillTone = 'danger' | 'warning' | 'neutre' | 'estime' | 'inconnu';

const DAY_MS = 86_400_000;

/** Shown before the relative day of an expired batch, as in the approved
 *  mockup; a UI label, French like every other one. */
const EXPIRED_LABEL = 'périmé';

function toDayNumber(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/** Civil days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

/** `iso` plus `days` civil days, in the strict `YYYY-MM-DD` the server validates. */
export function addDays(iso: string, days: number): string {
  const d = new Date((toDayNumber(iso) + days) * DAY_MS);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Earliest date first, undated last; ties keep a stable order by id. */
function byDate(a: Lot, b: Lot): number {
  if (a.best_before !== b.best_before) {
    if (a.best_before === null) return 1;
    if (b.best_before === null) return -1;
    return a.best_before < b.best_before ? -1 : 1;
  }
  return a.id - b.id;
}

/** Whether the batch belongs on the eat-soon card: expired, or due within
 *  the threshold, bound included — `manager.summary`'s `expiring` rule. */
function isUrgent(lot: Lot, today: string, alertDays: number): boolean {
  return lot.best_before !== null && daysBetween(today, lot.best_before) <= alertDays;
}

/** The cards of the Stock tab. A batch on the eat-soon card is not repeated
 *  under its location. Location cards follow the locations' own `position`;
 *  an empty location gets no card; a batch whose location is not in the list
 *  (deleted meanwhile, list not reloaded) still gets one, last. */
export function groupesStock(
  lots: Lot[], locations: StockLocation[], today: string, alertDays: number,
  toStore: LigneARanger[] = [],
): StockGroups {
  const soon = lots.filter((l) => isUrgent(l, today, alertDays)).sort(byDate);
  const groups = new Map<number, LocationGroup>();
  const ordered = [...locations].sort((a, b) => a.position - b.position);
  for (const l of ordered) groups.set(l.id, { locationId: l.id, emplacement: l.name, lots: [] });
  for (const lot of lots) {
    if (isUrgent(lot, today, alertDays)) continue;
    let group = groups.get(lot.location_id);
    if (!group) {
      group = { locationId: lot.location_id, emplacement: lot.location_name, lots: [] };
      groups.set(lot.location_id, group);
    }
    group.lots.push(lot);
  }
  const byLocation = [...groups.values()].filter((g) => g.lots.length > 0);
  for (const g of byLocation) g.lots.sort(byDate);
  return { aRanger: toStore, vite: soon, parEmplacement: byLocation };
}

/** Items with their names folded once, by the shared folding of `fold.ts`
 *  (accents, case and every script behave as in the rest of the panel and on
 *  the server). Built when a list is loaded, so a keystroke folds only the
 *  query, never the whole stock again. */
export type NameIndex<T> = { items: T[]; folded: string[] };

export function indexByName<T extends { product_name: string }>(items: T[]): NameIndex<T> {
  return { items, folded: items.map((item) => foldText(item.product_name)) };
}

/** What the search keeps: `matchesSearch`'s rule, on pre-folded names. The
 *  same array comes back for an empty query, so a memo keyed on it holds. */
export function filterByName<T>(index: NameIndex<T>, query: string): T[] {
  const needle = foldText(query.trim());
  if (needle === '') return index.items;
  return index.items.filter((_, i) => index.folded[i].includes(needle));
}

const relativeFormats = new Map<string | undefined, Intl.RelativeTimeFormat>();

/** A distance in days as the locale says it ("yesterday", "in 3 days",
 *  "3日後"…). Coarser units as the date moves away, so a jar of honey does
 *  not read "in 412 days". */
function relativeText(days: number, locale: string | undefined): string {
  let rtf = relativeFormats.get(locale);
  if (!rtf) {
    rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
    relativeFormats.set(locale, rtf);
  }
  const distance = Math.abs(days);
  if (distance < 14) return rtf.format(days, 'day');
  if (distance < 60) return rtf.format(Math.round(days / 7), 'week');
  if (distance < 730) return rtf.format(Math.round(days / 30.4375), 'month');
  return rtf.format(Math.round(days / 365.25), 'year');
}

/** The date pill of a batch. "~" before the text marks a date estimated at
 *  the end of a trip and not checked yet; "date ?" a batch with none; an
 *  expired batch reads `EXPIRED_LABEL` then the relative day.
 *  Tone, first match wins: expired → `danger` (even when estimated: that it
 *  is past matters more than that it was guessed, and the "~" still says
 *  so); estimated → `estime`; within the threshold → `warning`; else `neutre`. */
export function pastilleDate(
  lot: Lot, today: string, locale: string | undefined, alertDays: number,
): { texte: string; ton: PillTone } {
  if (lot.best_before === null) return { texte: 'date ?', ton: 'inconnu' };
  const days = daysBetween(today, lot.best_before);
  const estimated = Boolean(lot.best_before_estimated);
  const text = `${estimated ? '~' : ''}${relativeText(days, locale)}`;
  if (days < 0) {
    return { texte: `${estimated ? '~' : ''}${EXPIRED_LABEL} ${relativeText(days, locale)}`, ton: 'danger' };
  }
  if (estimated) return { texte: text, ton: 'estime' };
  if (days <= alertDays) return { texte: text, ton: 'warning' };
  return { texte: text, ton: 'neutre' };
}

const UNITS: Record<Exclude<BaseUnit, 'piece'>, string> = { g: 'gram', ml: 'milliliter' };
const quantityFormats = new Map<string, Intl.NumberFormat>();

/** A quantity in the locale's digits and separators, with the unit symbol
 *  where the locale puts it; pieces are a bare number. */
export function formatQuantity(quantity: number, unit: BaseUnit, locale: string | undefined): string {
  const key = `${locale}|${unit}`;
  let nf = quantityFormats.get(key);
  if (!nf) {
    nf = unit === 'piece'
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
      : new Intl.NumberFormat(locale, {
        style: 'unit', unit: UNITS[unit], unitDisplay: 'short', maximumFractionDigits: 2,
      });
    quantityFormats.set(key, nf);
  }
  return nf.format(quantity);
}
