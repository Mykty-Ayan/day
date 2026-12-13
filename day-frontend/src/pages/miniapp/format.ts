/** Formatting and date maths for the Mini App. Kept out of the component
 *  module so fast refresh stays reliable there. */

/** The app calls Kazakh "kz"; Intl knows it as "kk" and silently falls back to en-US otherwise. */
export function intlLocale(language: string): string {
  return language === 'kz' ? 'kk' : language
}

export function formatMoney(value: number, language: string): string {
  return new Intl.NumberFormat(intlLocale(language), { maximumFractionDigits: 0 }).format(value)
}

/** Kopecks kept: what a confirmation names is what the operation sends. */
export function formatMoneyExact(value: number, language: string): string {
  return new Intl.NumberFormat(intlLocale(language), { maximumFractionDigits: 2 }).format(value)
}

/** "24 нояб" → "24 ноя"-style, as `formatDayMonth`: one card had "24 нояб.", "26 нояб" and "13 дек". */
export function formatDay(value: string, language: string): string {
  return formatDayMonth(value, language)
}

/** "пт, 6 дек": the weekday and a short date, as the home rows and the done screens name a day. */
export function formatDayShort(value: string, language: string): string {
  return new Date(value)
    .toLocaleDateString(intlLocale(language), { weekday: 'short', day: 'numeric', month: 'short' })
    .replace(/\./g, '')
}

/** "7 дек": a day without its weekday, as "busy until" names it. */
export function formatDayMonth(value: string, language: string): string {
  return new Date(value).toLocaleDateString(intlLocale(language), { day: 'numeric', month: 'short' }).replace(/\./g, '')
}

export function formatTime(value: string, language: string): string {
  return new Date(value).toLocaleTimeString(intlLocale(language), { hour: '2-digit', minute: '2-digit' })
}

export function toISODate(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
    value.getDate(),
  ).padStart(2, '0')}`
}

export function addDays(value: Date, days: number): Date {
  const next = new Date(value)
  next.setDate(next.getDate() + days)
  return next
}

/** When a stay is, as a row names it: "пт, 4 дек → вс, 6 дек", or by the hour "пт, 4 дек · 16:40–19:40". */
export function stayWhen(stay: { check_in: string; check_out: string; rental_mode: string }, language: string): string {
  const day = (value: string) => formatDayShort(value, language)
  return stay.rental_mode === 'hourly'
    ? `${day(stay.check_in)} · ${formatTime(stay.check_in, language)}–${formatTime(stay.check_out, language)}`
    : `${day(stay.check_in)} → ${day(stay.check_out)}`
}
