/** Amounts of money, in the household's currency and the person's locale.
 *
 *  Both come from Home Assistant: `hass.config.currency` (ISO 4217, set in
 *  General settings) and `hass.locale.language` (the profile's language).
 *  `Intl.NumberFormat` then places the symbol, the separators and the number
 *  of decimals (two for EUR, none for JPY, three for KWD). */
export type MoneyFormat = { locale: string; currency: string };

const formatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(value: number, format: MoneyFormat): string {
  const key = `${format.locale}|${format.currency}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(format.locale, { style: 'currency', currency: format.currency });
    formatters.set(key, formatter);
  }
  return formatter.format(value);
}

function currencyFormatter(format: MoneyFormat): Intl.NumberFormat {
  return new Intl.NumberFormat(format.locale, { style: 'currency', currency: format.currency });
}

/** The currency's symbol as this locale writes it (« € », « $ », « ￥ »),
 *  for a per-piece price label. */
export function currencySymbol(format: MoneyFormat): string {
  return currencyFormatter(format).formatToParts(0).find((p) => p.type === 'currency')?.value
    ?? format.currency;
}

/** An amount as an input field shows it: the locale's decimal separator and
 *  the currency's decimals (none for JPY), with no symbol and no grouping,
 *  so it reads back through `parseNumber` as typed. Western digits, which
 *  `parseNumber` reads in every locale besides the locale's own. */
export function formatAmountForInput(value: number, format: MoneyFormat): string {
  const digits = currencyFormatter(format).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(format.locale, {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
    useGrouping: false, numberingSystem: 'latn',
  }).format(value);
}
