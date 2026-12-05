/** Lecture des nombres saisis à la main, et leur affichage en français. */

export type ParsedNumber = { ok: true; value: number | null } | { ok: false };

/** A numeric field typed by hand can be empty (erased on purpose →
 *  `null`), a valid number, or text that is not one — never a silent
 *  `NaN`: `Number('1,5')` is `NaN`, `NaN !== previousValue` is always true,
 *  and `JSON.stringify(NaN)` is `'null'`. A real incident showed that a
 *  plain decimal comma was enough to erase a restocking threshold silently
 *  while letting the user believe the save had succeeded. So the comma is
 *  accepted like the point; everything else is refused explicitly
 *  (`{ok:false}`) rather than guessing a number inside text ("7 jours" is
 *  not 7). */
export function parseNumber(input: string): ParsedNumber {
  const text = input.trim();
  if (text === '') return { ok: true, value: null };
  const parsed = Number(text.replace(',', '.'));
  if (!Number.isFinite(parsed)) return { ok: false };
  return { ok: true, value: parsed };
}

/** A number written the French way, without a useless trailing zero. */
export function formatNumber(value: number): string {
  return (Math.round(value * 100) / 100).toString().replace('.', ',');
}

/** A number written the way the person's locale writes it (« 0,5 » in French,
 *  « 0.5 » in English), at most two decimals. `formatNumber` above is
 *  French only; screens that know the Home Assistant locale use this one. */
export function formatLocalNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

/** Les fractions qu'on écrit vraiment en cuisine, et rien d'autre.
 *
 *  Volontairement court : on veut « ½ » et « ¾ », pas une bibliothèque de
 *  rationnels. Ce qui ne tombe pas sur l'une de ces cinq valeurs se lit
 *  simplement à la virgule. */
const FRACTIONS: ReadonlyArray<readonly [number, string]> = [
  [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'],
];

/** La tolérance de reconnaissance d'une fraction. `1/3` vaut 0,3333… en
 *  binaire : comparer à l'égalité stricte ne reconnaîtrait jamais un tiers,
 *  et une tolérance trop large ferait passer 0,4 pour un tiers. */
const TOLERANCE = 0.005;

/** Un nombre écrit comme on le dit : « ½ », « 1 ½ », « 2 ».
 *
 *  Grocy affichait « ½ » et le stockait tel quel. Ici `amount` vaut `0.5` en
 *  base et c'est le RENDU qui écrit la fraction : un seul nombre stocké,
 *  plusieurs façons de le lire. */
export function formaterFraction(value: number): string {
  const entier = Math.floor(value);
  const reste = value - entier;
  if (reste < TOLERANCE) return String(entier);
  for (const [fraction, glyphe] of FRACTIONS) {
    if (Math.abs(reste - fraction) < TOLERANCE) {
      return entier === 0 ? glyphe : `${entier} ${glyphe}`;
    }
  }
  return formatNumber(value);
}

/** Le pluriel français d'une mesure ou d'un conditionnement, à partir de deux.
 *
 *  Le `s` va sur le NOM DE TÊTE : deux valent « cuillères à soupe », jamais
 *  « cuillère à soupes ». Même règle que côté Python (`domain/recipes.py`). */
function pluriel(nom: string, quantite: number): string {
  if (quantite < 2) return nom;
  const [tete, ...suite] = nom.split(' ');
  const accorde = tete.endsWith('s') ? tete : `${tete}s`;
  return [accorde, ...suite].join(' ');
}

const UNITE_LISIBLE: Record<string, string> = { g: 'g', ml: 'ml', piece: '' };

/** La quantité d'une ligne de recette, telle qu'on la lit.
 *
 *  Une quantité inconnue rend une chaîne VIDE, jamais « 0 » : `null` veut dire
 *  inconnu, et afficher zéro affirmerait qu'il n'en faut pas.
 *
 *  Les fractions ne servent QUE pour un produit suivi à la pièce. Personne ne
 *  dit « ½ cuillère à soupe d'huile » en cuisine, et « ½ g » serait ridicule :
 *  une demi-cuillère s'écrit « 0,5 cuillère à soupe ». */
export function formaterQuantiteRecette(
  quantite: number | null,
  unite: 'g' | 'ml' | 'piece',
  mesure: string | null,
  conditionnement: string | null,
): string {
  if (quantite === null) return '';
  const nom = conditionnement ?? mesure;
  if (nom) return `${formatNumber(quantite)} ${pluriel(nom, quantite)}`;
  if (unite === 'piece') return formaterFraction(quantite);
  return `${formatNumber(quantite)} ${UNITE_LISIBLE[unite]}`.trim();
}
