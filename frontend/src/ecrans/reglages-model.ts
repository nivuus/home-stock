/** What the settings screen reads about stores and recurring purchases, and
 *  the one reorder rule its three reorderable lists share. */

/** One aisle in ONE store's route, as `home_stock/store/aisles` returns it.
 *  `mean_rank` stays visible even on a pinned row: one must SEE that the
 *  learning contradicts it. */
export type RayonMagasin = {
  store_id: number;
  aisle_id: number;
  position: number;
  source: 'learned' | 'manual';
  mean_rank: number | null;
  observed_sessions: number;
  updated_at: string | null;
  aisle_name: string;
  default_position: number;
};

export type ParcoursMagasin = {
  store_id: number;
  aisles: RayonMagasin[];
  observed_sessions: number;
  required_sessions: number;
  reliable: boolean;
};

export type Recurrente = {
  id: number;
  product_id: number | null;
  free_text: string | null;
  quantity: number | null;
  every_days: number;
  last_added_on: string | null;
  active: number;
  product_name: string | null;
  base_unit: string | null;
};

/** Moves the element at `index` up (or down) one step: a plain swap, never
 *  a sort, so the order of everything else stays put. `null` when the move
 *  makes no sense (already at the top or bottom), so the caller knows to
 *  send nothing. */
export function moveItem<T>(list: T[], index: number, step: -1 | 1): T[] | null {
  const target = index + step;
  if (target < 0 || target >= list.length) return null;
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}
