/** The shopping tab's data and the pure rules over it: which of the three
 *  states shows, which store is preselected, how the cart groups, what the
 *  recap says. No element, no request: `ecrans/courses.ts` renders, the
 *  panel's `ShoppingController` holds the state.
 *
 *  The cart lines arrive from `home_stock/session/current` already sorted by
 *  aisle then name (the route through the shop), and the list items from
 *  `home_stock/list/items` sorted by the learned aisle order of the trip's
 *  store: everything here groups contiguous runs, and never sorts again.
 *  Totals are the server's, never recomputed from the lines shown. */
import { formatInstantDay } from './dates';
import type { BaseUnit } from './stock-groupes';
import type { ListLine as ListItem } from './ecrans/liste';

/** A cart line, exactly as `home_stock/session/current` returns it. */
export type CartLine = {
  id: number;
  article_id: number;
  quantity: number;
  unit_price: number | null;
  stored_at: string | null;
  batch_id: number | null;
  product_id: number;
  product_name: string;
  base_unit: BaseUnit;
  default_location_id: number | null;
  default_shelf_life_days: number | null;
  days_after_opening: number | null;
  article_label: string | null;
  brand: string | null;
  image: string | null;
  net_quantity: number | null;
  aisle_name: string | null;
  aisle_position: number;
  /** 1 when the line is off the shopping list (`repo._OFF_LIST_SQL`, the
   *  rule `totals.off_list_lines` counts). Absent from an older server. */
  off_list?: number;
};

/** The trip itself (not a line). */
export type TripHeader = {
  id: number;
  state: 'shopping' | 'to_store' | 'done';
  store: string | null;
  started_at: string;
  closed_at: string | null;
};

/** The cart's totals: one total, and how much of it is observed or guessed.
 *  The breakdown fields are optional: older answers do not carry them. */
export type Totals = {
  lines: number;
  pending: number;
  total: number;
  observed?: number;
  estimated?: number;
  unpriced_lines?: number;
  off_list_lines?: number;
  checked_items?: number;
  list_items?: number;
};

/** A store, as `home_stock/stores/list` returns it. */
export type Store = {
  id: number;
  name: string;
  position: number;
  active: number;
  observed_sessions: number;
  last_seen: string | null;
};

/** What `home_stock/session/current` returns while a trip is open. */
export type SessionData = {
  session: TripHeader;
  lines: CartLine[];
  totals: Totals;
  stores: Store[];
};

/** What `home_stock/session/finish` answers (`finish_shopping._outcome`). */
export type FinishResult = {
  session_id: number;
  stored: { line_id: number; batch_id: number }[];
  to_store: number[];
  unticked_removed: number;
  total: number;
};

/** A trip finished from this tab, held in memory until « Fermer »: the
 *  cart as it was at the tap, and the server's result once it arrives
 *  (`null` while the finish waits in the offline queue). */
export type FinishedTrip = {
  sessionId: number;
  store: string | null;
  cartLines: number;
  cartTotal: number;
  result: FinishResult | null;
};

export type ShoppingState = 'avant' | 'en-magasin' | 'termine';

/** A finished trip shows until it is closed; then an open trip, if any;
 *  then the start. */
export function shoppingState(session: SessionData | null, finished: FinishedTrip | null): ShoppingState {
  if (finished) return 'termine';
  return session?.session.state === 'shopping' ? 'en-magasin' : 'avant';
}

/** The store to preselect: the last one used (`list/items` answers it,
 *  across every trip), else the first of the list; `null` with no store. */
export function preselectedStore(stores: Store[], lastStoreId: number | null): Store | null {
  return stores.find((s) => s.id === lastStoreId) ?? stores[0] ?? null;
}

/** The recap of a finished trip: what went into stock, what waits on the
 *  Stock tab's « À ranger » card, hand-ticked items taken off the list, and
 *  the total. While the finish is queued, only the cart as tapped is known. */
export type Recap =
  | { pending: true; lines: number; total: number }
  | { pending: false; stored: number; toStore: number; untickedRemoved: number; total: number };

export function recapOf(trip: FinishedTrip): Recap {
  if (!trip.result) return { pending: true, lines: trip.cartLines, total: trip.cartTotal };
  const r = trip.result;
  return { pending: false, stored: r.stored.length, toStore: r.to_store.length,
           untickedRemoved: r.unticked_removed, total: r.total };
}

/** One tap of − or + on a cart line: a pack. Per piece, one; by weight, the
 *  pack's weight when known, else one base unit rather than a dead button. */
export function packStep(line: CartLine): number {
  if (line.base_unit === 'piece') return 1;
  return line.net_quantity && line.net_quantity > 0 ? line.net_quantity : 1;
}

/** Contiguous runs of the same aisle, in the order received. */
export function groupByAisle<T extends { aisle_name: string | null }>(
  items: T[], unnamed: string,
): { aisle: string; items: T[] }[] {
  const groups: { aisle: string; items: T[] }[] = [];
  for (const item of items) {
    const aisle = item.aisle_name ?? unnamed;
    const last = groups[groups.length - 1];
    if (last && last.aisle === aisle) last.items.push(item);
    else groups.push({ aisle, items: [item] });
  }
  return groups;
}

/** The list items still to find in the shop: neither ticked nor removed,
 *  in the server's aisle order. */
export function stillOnList(items: ListItem[]): ListItem[] {
  return items.filter((i) => i.checked_at === null && i.removed_at === null);
}

/** `home_stock/session/last_finished`: the latest finished trip whose
 *  receipt is not photographed yet. `finished_at` is stored naive UTC. */
export type LastFinished = {
  session_id: number;
  store: string | null;
  finished_at: string;
  total: number;
};

/** The day a trip finished: the person's locale, Home Assistant's time zone
 *  (`hass.config.time_zone`), never the device's. */
export function finishedDay(finishedAt: string, locale: string | undefined,
                            timeZone: string | undefined): string {
  return formatInstantDay(finishedAt, locale, timeZone);
}
