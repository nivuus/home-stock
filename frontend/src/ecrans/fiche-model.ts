/** What `home_stock/lookup` returns for a scanned code, and the pure helpers
 *  that read it: the identity of the item (Open Food Facts, the catalogue
 *  product it attaches to, its known weight and price). The item sheet
 *  (`fiche.ts`) renders it; nothing here touches the network. */

export type UniteBase = 'g' | 'ml' | 'piece';

export type Off = {
  off_source: string;
  aisle: string;
  label: string | null;
  generic_name: string | null;
  brand: string | null;
  net_quantity: number | null;
  net_unit: string | null;
  image: string | null;
  nutriscore: string | null;
  nova: number | null;
  ecoscore: string | null;
  allergens: string | null;
  traces: string | null;
  additives: string | null;
  off_labels: string | null;
  nutrition_per_100: Record<string, number> | null;
  rejections: string[];
};

export type Candidat = { product_id: number; name: string; score: number };

export type Prix = {
  price_per_base_unit: number | null;
  source: 'store' | 'open_prices' | 'last_known' | null;
  store: string | null;
};

export type OffreConversion = { product_id: number; to_unit: string; reference_quantity: number };

export type RapportConversion = {
  applied: boolean;
  already_converted?: boolean;
  articles: number;
  batches: number;
  movements: number;
  articles_using_reference: unknown[];
};

export type ResultatLookup = {
  code: string;
  known: boolean;
  article: Record<string, any> | null;
  product: Record<string, any> | null;
  off: Off | null;
  off_raw: Record<string, any> | null;
  off_source: string | null;
  candidates: Candidat[];
  preselected_product_id: number | null;
  price: Prix | null;
  conversion_offer: OffreConversion | null;
  throttled: boolean;
  timed_out: boolean;
};

export type ArticleCree = { article_id: number; product_id: number; created: boolean; off_dropped_fields: string[] };

export type ArticlePret = {
  articleId: number;
  quantite: number;
  prixUnitaire: number | null;
  mode: 'panier' | 'rangement';
  offDroppedFields: string[];
};

/** The French name of each Open Food Facts column, to say which ones were
 *  judged too unreliable to be stored. A key missing here is shown as is
 *  rather than dropped; a raw column name such as `net_quantity` never
 *  reaches the French panel when it is listed. */
export const LIBELLES_CHAMPS: Record<string, string> = {
  label: 'nom', brand: 'marque', net_quantity: 'poids net', image: 'image',
  kcal_per_base_unit: 'calories', proteins: 'protéines', carbohydrates: 'glucides',
  sugars: 'sucres', added_sugars: 'sucres ajoutés', fat: 'matières grasses',
  saturated_fat: 'graisses saturées', fiber: 'fibres', salt: 'sel',
  nutriscore: 'Nutri-Score', nova: 'classification NOVA', ecoscore: 'Éco-score',
  allergens: 'allergènes', traces: 'traces', additives: 'additifs',
  off_labels: 'labels', off_raw: 'réponse Open Food Facts',
};

export function libellesChamps(colonnes: string[]): string {
  return colonnes.map((c) => LIBELLES_CHAMPS[c] ?? c).join(', ');
}

/** The weight already on record, never a guessed one: the article's when it
 *  exists, else the one Open Food Facts gives for the scanned pack (the same
 *  whatever product is chosen: it is the pack's weight, not the product's). */
export function poidsDejaConnu(resultat: ResultatLookup): number | null {
  return resultat.known ? (resultat.article?.net_quantity ?? null) : (resultat.off?.net_quantity ?? null);
}

export function texteProvenancePrix(prix: Prix | null): string {
  if (!prix || prix.price_per_base_unit == null || !prix.source) return 'Aucun prix connu';
  if (prix.source === 'store') return prix.store ? `dernier prix ${prix.store}` : 'dernier prix en magasin';
  if (prix.source === 'open_prices') return 'Open Prices';
  return 'dernier prix connu';
}

export function kcalPour100g(resultat: ResultatLookup): number | null {
  const direct = resultat.off?.nutrition_per_100?.kcal;
  if (direct != null) return direct;
  const parBase = resultat.article?.kcal_per_base_unit;
  const unite = resultat.product?.base_unit;
  if (parBase != null && (unite === 'g' || unite === 'ml')) return parBase * 100;
  return null;
}

/** The message of a websocket error, or a generic French sentence. */
export function messageErreur(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err
      && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return 'Une erreur est survenue.';
}
