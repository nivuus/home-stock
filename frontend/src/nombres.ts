/** Numbers typed by hand and numbers shown, both in the person's locale
 *  (`hass.locale.language`): « 1,5 » in French, « 1.5 » in English. Never
 *  one language's habits for everyone.
 *
 *  Built on `Intl.NumberFormat` (`formatToParts` gives the locale's decimal
 *  and group marks and its digits). `@internationalized/number`'s
 *  `NumberParser` was tried and declined: it reads « 0x10 » as 16, « 1,5 »
 *  in English as 15 and « 1.5 » in French as nothing, the exact silent
 *  misreadings this module exists to refuse. */

export type ParsedNumber = { ok: true; value: number | null } | { ok: false };

const formatters = new Map<string, Intl.NumberFormat>();

function numberFormat(locale: string | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    formatters.set(key, format);
  }
  return format;
}

/** A number as the locale writes it, at most two decimals, no useless
 *  trailing zero. `useGrouping: false` for a value an input shows and reads
 *  back. `locale` undefined: the runtime's own, never a fixed one. */
export function formatNumber(value: number, locale: string | undefined,
                             options: Intl.NumberFormatOptions = {}): string {
  return numberFormat(locale, { maximumFractionDigits: 2, ...options }).format(value);
}

/** A number as an input field shows it: the locale's decimal mark, no
 *  grouping, every decimal the value has, so `parseNumber` reads back the
 *  exact value when the field is left untouched. */
export function formatNumberForInput(value: number, locale: string | undefined): string {
  return formatNumber(value, locale, { useGrouping: false, maximumFractionDigits: 20 });
}

/** Every kind of space a locale groups digits with (fr: U+202F, others
 *  U+00A0 or U+0020) reads as one. */
const SPACES = /[\s\u00a0\u2007\u2009\u202f]/g;

type Marks = { decimal: string; group: string; digits: Map<string, string> };

const marksByLocale = new Map<string, Marks>();

/** The locale's decimal and group marks, and its digits (Arabic-Indic,
 *  Devanagari… mapped to ASCII). Read from a number with five integer digits
 *  and a decimal, so every locale shows both marks. */
function marksOf(locale: string | undefined): Marks {
  const key = locale ?? '';
  let marks = marksByLocale.get(key);
  if (!marks) {
    const format = numberFormat(locale, { useGrouping: true, minimumFractionDigits: 1 });
    const parts = format.formatToParts(12345.6);
    const digits = new Map<string, string>();
    for (let d = 0; d <= 9; d += 1) digits.set(numberFormat(locale, {}).format(d), String(d));
    marks = {
      decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
      group: (parts.find((p) => p.type === 'group')?.value ?? ',').replace(SPACES, ' '),
      digits,
    };
    marksByLocale.set(key, marks);
  }
  return marks;
}

/** True when `integer` is grouped the way people group: threes after the
 *  first group, or exactly as the locale itself writes that number (en-IN's
 *  « 1,00,000 »). */
function wellGrouped(integer: string, group: string, locale: string | undefined): boolean {
  if (!integer.includes(group)) return true;
  const plain = integer.split(group).join('');
  const threes = integer.split(group).every((g, i) => (i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(g));
  const asWritten = numberFormat(locale, { useGrouping: true, numberingSystem: 'latn' })
    .format(Number(plain)).replace(SPACES, ' ');
  return threes || asWritten === integer;
}

/** A numeric field typed by hand can be empty (erased on purpose → `null`),
 *  a number, or text that is not one, refused (`{ok:false}`), never a silent
 *  `NaN` or a guess. A real incident: a decimal comma was enough to erase a
 *  restocking threshold while the save looked successful.
 *
 *  Accepted: the locale's decimal mark; « . » as a decimal too wherever it
 *  is not the group mark (a French keypad offers it); group marks only where
 *  they make a well-formed group, so « 1,5 » in English or « 1.5 » in
 *  German is refused rather than read as 15; the locale's own digits.
 *  Refused: two decimal marks, letters (« 7 jours »), `0x10`, `1e3`. */
export function parseNumber(input: string, locale: string | undefined): ParsedNumber {
  const trimmed = input.trim();
  if (trimmed === '') return { ok: true, value: null };
  const { decimal, group, digits } = marksOf(locale);
  let text = '';
  // Bidi marks (RTL locales wrap signs in them) carry no value.
  for (const char of trimmed.replace(SPACES, ' ').replace(/[\u200e\u200f\u061c]/g, '')) {
    text += digits.get(char) ?? char;
  }
  text = text.replace(/^[\u2212]/, '-');
  const sign = text.startsWith('-') ? '-' : '';
  const body = sign ? text.slice(1) : text;
  const decimals = [decimal, ...(group !== '.' && decimal !== '.' ? ['.'] : [])];
  const at = Math.max(...decimals.map((mark) => body.lastIndexOf(mark)));
  const integer = at >= 0 ? body.slice(0, at) : body;
  const fraction = at >= 0 ? body.slice(at + 1) : '';
  if (!wellGrouped(integer, group, locale)) return { ok: false };
  const normalized = `${sign}${integer.split(group).join('')}${at >= 0 ? `.${fraction}` : ''}`;
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) return { ok: false };
  return { ok: true, value: Number(normalized) };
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
export function formaterFraction(value: number, locale: string | undefined): string {
  const entier = Math.floor(value);
  const reste = value - entier;
  if (reste < TOLERANCE) return formatNumber(entier, locale);
  for (const [fraction, glyphe] of FRACTIONS) {
    if (Math.abs(reste - fraction) < TOLERANCE) {
      return entier === 0 ? glyphe : `${formatNumber(entier, locale)} ${glyphe}`;
    }
  }
  return formatNumber(value, locale);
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
  locale: string | undefined,
): string {
  if (quantite === null) return '';
  const nom = conditionnement ?? mesure;
  if (nom) return `${formatNumber(quantite, locale)} ${pluriel(nom, quantite)}`;
  if (unite === 'piece') return formaterFraction(quantite, locale);
  return `${formatNumber(quantite, locale)} ${UNITE_LISIBLE[unite]}`.trim();
}
