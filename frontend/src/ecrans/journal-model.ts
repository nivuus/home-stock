/** What the journal's websocket commands return, and the French names the
 *  journal screen gives them. Types and constants only: `journal.ts` renders
 *  the day and the series, `journal-corrections.ts` the corrections. */

export type Granularite = 'day' | 'week' | 'month';

/** One journal line as `home_stock/journal/day` returns it: a stock exit
 *  (eaten, thrown away or expired), never an entry. */
export type EntreeJournal = {
  id: number;
  occurred_at: string;
  product_name: string;
  quantity: number;
  base_unit: string;
  reason: string;
  // The server freezes NULL when no kcal rate was known at the time of the
  // movement (spec: that freeze is the invariant, not a rare case). A
  // non-nullable type here would let `Math.round(null)` silently print
  // "0 kcal" where the true answer is "unknown".
  kcal: number | null;
  parts_total: number | null;
  parts_mine: number | null;
  batch_id?: number | null;
  /** The movement THIS line reverses, if any. */
  corrects_id?: number | null;
  /** The reversal that cancels this line, if any. */
  corrected_by?: number | null;
};

/** What `home_stock/movement/correction_preview` answers: what the
 *  correction will do, before the tap. */
export type ApercuCorrection = {
  movement_id: number;
  product_name: string | null;
  base_unit: string | null;
  quantity: number;
  kcal: number | null;
  cost: number | null;
  reason: string;
  occurred_at: string;
  batch_id: number | null;
  batch_entered_at: string | null;
  meal_id?: number | null;
  correctable: boolean;
  refusal: string | null;
};

export type TotauxJournal = {
  kcal: number;
  cost: number;
  waste_cost: number;
  unvalued: number;
  proteins?: number;
  salt?: number;
};

export type JourJournal = {
  food_day: string;
  start: string;
  end: string;
  entries: EntreeJournal[];
  totals: TotauxJournal;
  /** The caps set in the entry's options. Absent until someone sets one:
   *  the screen then looks exactly as it did before goals existed. */
  goals?: Record<string, number>;
  /** The mean of the seven CLOSED food days, as the summary publishes it. */
  week_mean?: Partial<TotauxJournal>;
};

/** The nine nutrients a goal can target, in French with their unit. The
 *  server returns the keys, the panel the sentences, as `tri.ts` does for
 *  the bins. */
export const LIBELLE_NUTRIMENT: Record<string, { nom: string; unite: string }> = {
  kcal: { nom: 'Énergie', unite: 'kcal' },
  proteins: { nom: 'Protéines', unite: 'g' },
  carbohydrates: { nom: 'Glucides', unite: 'g' },
  sugars: { nom: 'Sucres', unite: 'g' },
  added_sugars: { nom: 'Sucres ajoutés', unite: 'g' },
  fat: { nom: 'Matières grasses', unite: 'g' },
  saturated_fat: { nom: 'Graisses saturées', unite: 'g' },
  fiber: { nom: 'Fibres', unite: 'g' },
  salt: { nom: 'Sel', unite: 'g' },
};

export type SeauJournal = { label: string; kcal: number; cost: number; waste_cost: number };
export type SerieJournal = { granularity: Granularite; buckets: SeauJournal[] };

/** How many buckets `journal/series` is asked for, per granularity: two
 *  weeks of days, a year of weeks or of months. */
export const NOMBRE_DE_SEAUX: Record<Granularite, number> = { day: 14, week: 12, month: 12 };

export const LIBELLE_GRANULARITE: Record<Granularite, string> = {
  day: 'Jours', week: 'Semaines', month: 'Mois',
};
