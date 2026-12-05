/** Dates as the person's locale writes them, in the household's time zone.
 *
 *  Two kinds of value come from the server, and they are not read alike:
 *  - a civil date (`YYYY-MM-DD`: a best-before, a purchase day) names a day,
 *    not an instant: read at UTC midnight and written in UTC, so no time
 *    zone can move it to the day before;
 *  - an instant (`finished_at`, `captured_at`, a battery event) is stored
 *    as naive UTC (`datetime.now(UTC).replace(tzinfo=None).isoformat()`,
 *    `_now()` on the server): read as UTC, written in Home Assistant's time
 *    zone (`hass.config.time_zone`), never the device's. */

const formats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    formats.set(key, format);
  }
  return format;
}

const CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A civil date in the locale; anything else comes out as it came. */
export function formatCivilDate(iso: string, locale: string | undefined,
                                style: 'short' | 'medium' = 'medium'): string {
  const m = CIVIL.exec(iso);
  if (!m) return iso;
  return dateFormat(locale, { dateStyle: style, timeZone: 'UTC' })
    .format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

/** The server's timestamp as an instant: naive means UTC; one that carries
 *  its own offset (or `Z`) keeps it. `null` when it does not read. */
export function parseServerInstant(timestamp: string): Date | null {
  const text = timestamp.trim().replace(' ', 'T');
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(text);
  const moment = new Date(zoned ? text : `${text}Z`);
  return Number.isNaN(moment.getTime()) ? null : moment;
}

/** The day of an instant, in the household's time zone (`timeZone`
 *  undefined: the runtime's own). Unreadable: shown as it came. */
export function formatInstantDay(timestamp: string, locale: string | undefined,
                                 timeZone: string | undefined,
                                 style: 'short' | 'medium' = 'medium'): string {
  const moment = parseServerInstant(timestamp);
  if (!moment) return timestamp;
  return dateFormat(locale, { dateStyle: style, timeZone }).format(moment);
}
