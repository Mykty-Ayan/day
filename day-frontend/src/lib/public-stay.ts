/** The flat's page for guests: calendar layout, the price of a stay, its language. */

import type { CSSProperties } from 'react'
import { addDays, format, parseISO } from 'date-fns'
import { isAxiosError } from 'axios'
import type { PublicOffer } from '../api/public'
import { lastOf } from './utils'

export interface PublicNight {
  date: string
  price: number
  free: boolean
}

/** The days (yyyy-MM-dd) of a month (0-based), Monday first, with nulls before the 1st. */
export function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1)
  const blanks = (first.getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  return [
    ...Array<null>(blanks).fill(null),
    ...Array.from({ length: days }, (_, n) => format(new Date(year, month, n + 1), 'yyyy-MM-dd')),
  ]
}

/** A month's cells without its weeks that are all past: the calendar opens on this week. */
export function fromThisWeek(cells: (string | null)[], today: string): (string | null)[] {
  let start = 0
  while (start + 7 <= cells.length && cells.slice(start, start + 7).every((d) => d === null || d < today)) start += 7
  return cells.slice(start)
}

/** The days a stay cannot take: the nights taken, and every day the page has not
 *  loaded, up to `until` (the calendar's last cell). The first day past the loaded
 *  nights is among them: it may end a stay, never begin one. */
export function takenDays(nights: PublicNight[], until: string): Set<string> {
  const set = new Set(nights.filter((n) => !n.free).map((n) => n.date))
  const last = lastOf(nights)?.date
  if (!last) return set
  for (let day = addDays(parseISO(last), 1); format(day, 'yyyy-MM-dd') <= until; day = addDays(day, 1)) {
    set.add(format(day, 'yyyy-MM-dd'))
  }
  set.add(format(addDays(parseISO(last), 1), 'yyyy-MM-dd'))
  return set
}

/** The nights from check-in to the night before check-out: how many, what they
 *  cost, and whether every one is free. A night the page has not loaded is not free. */
export function stayQuote(nights: PublicNight[], checkIn: string, checkOut: string) {
  const byDate = new Map(nights.map((night) => [night.date, night]))
  let count = 0
  let total = 0
  let free = true
  for (let day = parseISO(checkIn); format(day, 'yyyy-MM-dd') < checkOut; day = addDays(day, 1)) {
    const night = byDate.get(format(day, 'yyyy-MM-dd'))
    count += 1
    total += night?.price ?? 0
    free = free && Boolean(night?.free)
  }
  return { count, total, free }
}

/** The stay picked, when a guest can book it from the page: every night free as loaded, no
 *  shorter than the flat takes and no longer than a page books; else null. */
export function bookableStay(stay: { nights: PublicNight[]; min_nights: number | null }, checkIn: string | null, checkOut: string | null) {
  if (!checkIn || !checkOut) return null
  const quote = stayQuote(stay.nights, checkIn, checkOut)
  return quote.free && quote.count >= (stay.min_nights ?? 1) && quote.count <= SITE_MAX_NIGHTS ? quote : null
}

/** Two dates as one range, «4–6 нояб.». Safari before 14.1 and some in-app browsers have no
 *  formatRange, and a page calling it fails: there the dates are joined by a dash. */
export function dateRange(format: Intl.DateTimeFormat, from: Date, to: Date): string {
  // Safari writes «4—6 дек.» with an em dash, Chrome «4–6 дек.»: a range takes the en dash.
  return typeof format.formatRange === 'function'
    ? format.formatRange(from, to).replace(/—/g, '–')
    : `${format.format(from)} – ${format.format(to)}`
}

/** "20–22 октября": a stay's dates as the guest's language says them. */
export function stayDates(locale: string, checkIn: string, checkOut: string): string {
  return dateRange(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }), parseISO(checkIn), parseISO(checkOut))
}

/** The link's stay as words: "20 октября, 15:00–18:00" by the hour, the dates by the night. */
export function offerDates(locale: string, offer: PublicOffer): string {
  if (offer.rental_mode !== 'hourly' || !offer.starts_at || !offer.ends_at) {
    return stayDates(locale, offer.check_in, offer.check_out)
  }
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })
  const [start, end] = [parseISO(offer.starts_at), parseISO(offer.ends_at)]
  // Hours past midnight end on the next day: both days are told.
  if (offer.ends_at.slice(0, 10) !== offer.starts_at.slice(0, 10)) {
    return `${day.format(start)}, ${clock(offer.starts_at)} – ${day.format(end)}, ${clock(offer.ends_at)}`
  }
  return `${day.format(start)}, ${clock(offer.starts_at)}–${clock(offer.ends_at)}`
}

/** "15:00" from a local time without a zone: read as written, never shifted. */
export function clock(localTime: string): string {
  return localTime.slice(11, 16)
}

export function isHourly(offer: PublicOffer): boolean {
  return offer.rental_mode === 'hourly'
}

// What a guest looks for first: comfort (Wi-Fi, air conditioning), the kitchen, the TV;
// a step-free entrance or a grab bar matter to fewer guests, and are found under «all».
const AMENITY_ORDER = ['comfort', 'kitchen', 'entertainment', 'bathroom', 'outdoor', 'safety', 'other', 'accessibility']

/** A flat's amenities, the ones most guests look for first; the order within a kind kept. */
export function amenitiesFirst<T extends { category?: string | null }>(amenities: T[]): T[] {
  const rank = (a: T) => {
    const at = AMENITY_ORDER.indexOf(a.category ?? 'other')
    return at < 0 ? AMENITY_ORDER.indexOf('other') : at
  }
  return amenities.map((a, n) => ({ a, n })).sort((x, y) => rank(x.a) - rank(y.a) || x.n - y.n).map(({ a }) => a)
}

export type RuleKind = 'smoke' | 'quiet' | 'pets' | 'party' | 'id' | 'cancel' | 'time' | 'other'

/** House rules as short items, one per line or sentence, each with its kind for an icon.
 *  Prose (a long sentence, or many) stays one text: null. */
export function ruleItems(text: string): { text: string; kind: RuleKind }[] | null {
  // No lookbehind in a pattern: Safari before 16.4 cannot read one, and the page would fail.
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean)
  const parts = (lines.length > 1 ? lines : text.replace(/([.!;])\s+/g, '$1\n').split('\n')).map((p) => p.trim().replace(/[.;]$/, '')).filter(Boolean)
  if (parts.length < 2 || parts.length > 8 || parts.some((p) => p.length > 60)) return null
  const kind = (p: string): RuleKind =>
    /кур|сигар|темекі|smok|vap|кальян/i.test(p) ? 'smoke'
      : /тиш|шум|тынысты|quiet|noise/i.test(p) ? 'quiet'
        : /живот|жануар|pet|собак|кошк/i.test(p) ? 'pets'
          : /вечерин|тусов|кеш|party/i.test(p) ? 'party'
            : /удостовер|паспорт|куәлік|passport/i.test(p) ? 'id'
              : /отмен|cancel/i.test(p) ? 'cancel'
                : /заезж|заезд|выех|выезд|check.?(in|out)|\d:\d\d/i.test(p) ? 'time'
                  : 'other'
  return parts.map((p) => ({ text: p, kind: kind(p) }))
}

/** The most nights a guest books from a public page (SITE_MAX_NIGHTS on the server):
 *  a longer stay is the host's to agree. */
export const SITE_MAX_NIGHTS = 30

/** What a night costs, for the price's own line: the cheapest free night ahead, «from» when the others cost more
 *  (weekends, dates priced by hand); the base price when no night is free. */
export function nightPrice(stay: { nights: PublicNight[]; prices: { night: number | null } }): { price: number; from: boolean } | null {
  if (stay.prices.night == null) return null
  const free = stay.nights.flatMap((n) => (n.free && n.price != null ? [n.price] : []))
  if (free.length === 0) return { price: stay.prices.night, from: false }
  const price = Math.min(...free)
  return { price, from: free.some((p) => p > price) }
}

/** «от 20 000 ₸ за ночь» in two: the words before the sum and after it, in each language's own order. `template`: the
 *  string with «|» for the sum. */
export function aroundPrice(template: string): [string, string] {
  const [before, after = ''] = template.split('|').map((words) => words.trim())
  return [before, after]
}

export function money(value: number, locale: string): string {
  return `${Math.round(value).toLocaleString(locale)}\u00a0₸`
}

/** The guest's dates and guests from the company's search (?in=&out=&guests=): the flat's page
 *  opens with them picked. Dates a guest cannot pick here (past, reversed, past the nights
 *  loaded up to `until`) are dropped. */
export function stayFromUrl(search: string, today: string, until: string) {
  const params = new URLSearchParams(search)
  const day = (key: string) => {
    const value = params.get(key) ?? ''
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null
  }
  const checkIn = day('in')
  const checkOut = day('out')
  const dates = checkIn && checkOut && checkIn >= today && checkOut > checkIn && checkOut <= until
  const guests = Number(params.get('guests'))
  return {
    checkIn: dates ? checkIn : null,
    checkOut: dates ? checkOut : null,
    guests: Number.isInteger(guests) && guests >= 1 && guests <= 50 ? guests : null,
  }
}

/** The catalogue's address for a city and a stay (?city=&in=&out=&guests=): the guest comes back
 *  from a flat's page to the same list, and a link to it can be sent on. */
export function catalogSearch(city: string | null, stay: { checkIn: string; checkOut: string; guests: number } | null): string {
  const params = new URLSearchParams()
  if (city) params.set('city', city)
  if (stay) {
    params.set('in', stay.checkIn)
    params.set('out', stay.checkOut)
    params.set('guests', String(stay.guests))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** The longest promo code an address carries: the server takes no longer one. */
export const PROMO_MAX = 64

/** A host's promo code from the address (?promo=), trimmed and cut to PROMO_MAX; null when there is none.
 *  Its letter case is the guest's: the server reads a code in any case. */
export function promoFromUrl(search: string): string | null {
  const code = (new URLSearchParams(search).get('promo') ?? '').trim().slice(0, PROMO_MAX).trim()
  return code || null
}

/** The `promo` the catalogue request carries: the code in the address, except after «show all flats»,
 *  when the list is the whole catalogue (the flats' links still carry the code). */
export function catalogPromoAsk(promo: string | null, showAll: boolean): string | null {
  return showAll ? null : promo
}

/** The Day code's card to show. The answer's own when it has one. Without one: the last seen, in the whole-catalogue
 *  view (its answer never has a code) and while a list loads; nothing once the code view's own answer came without
 *  it — the code stopped working since, and the card must not promise its discount. */
export function catalogCard<T>(answer: T | null | undefined, last: T | null, showAll: boolean, settled: boolean): T | null {
  if (answer) return answer
  return !showAll && settled ? null : last
}

/** The Day code's discount for the catalogue card: the key under `guestCatalog` and its words' variables.
 *  The percent is written in the guest's own way, without a needless «.00»; the sum is money. */
export function promoCardWords(
  promo: { discount_percent: string | null; discount_fixed: string | null },
  locale: string,
): { key: 'promoPercent' | 'promoFixed'; vars: { percent?: string; amount?: string } } {
  if (promo.discount_fixed) return { key: 'promoFixed', vars: { amount: money(Number(promo.discount_fixed), locale) } }
  return { key: 'promoPercent', vars: { percent: Number(promo.discount_percent).toLocaleString(locale, { maximumFractionDigits: 2 }) } }
}

/** An address with the guest's promo code added (?promo=): it goes along from page to page up to the booking. */
export function withPromo(href: string, promo: string | null): string {
  if (!promo) return href
  const at = href.indexOf('?')
  const params = new URLSearchParams(at < 0 ? '' : href.slice(at + 1))
  params.set('promo', promo)
  return `${at < 0 ? href : href.slice(0, at)}?${params}`
}

/** An address of a flat with the mark "came from Day's catalogue" (?from=catalog), kept next to a promo code.
 *  Only links from the catalogue and the city pages carry it: a company's own site does not. */
export function withFromCatalog(href: string, on: boolean): string {
  if (!on) return href
  const at = href.indexOf('?')
  const params = new URLSearchParams(at < 0 ? '' : href.slice(at + 1))
  params.set('from', 'catalog')
  return `${at < 0 ? href : href.slice(0, at)}?${params}`
}

/** Whether the address carries the catalogue mark. */
export function fromCatalogInUrl(search: string): boolean {
  return new URLSearchParams(search).get('from') === 'catalog'
}

/** A link that leads nowhere stays so: only a failed network is tried again. */
/** The secret of the sticker in the flat, from its NFC tag (?nfc=) or its QR code (?qr=): the page
 *  is opened by it. Null for the catalogue's link and any other: the server checks the value. */
export function stickerSecret(search: string): string | null {
  const params = new URLSearchParams(search)
  return params.get('nfc') || params.get('qr') || null
}

/** The page's address without the sticker's secret, the rest as it was. */
export function withoutSticker(href: string): string {
  const url = new URL(href)
  url.searchParams.delete('nfc')
  url.searchParams.delete('qr')
  return `${url.pathname}${url.search}${url.hash}`
}

export function retryNetwork(count: number, error: unknown): boolean {
  return !(isAxiosError(error) && error.response && error.response.status < 500) && count < 2
}

/** The app's three, and the guest pages' own: those come as bundles of the guest
 *  pages' strings (locales/guest/), loaded when picked. */
export const GUEST_LANGUAGES = ['ru', 'kz', 'en', 'zh', 'tr', 'de', 'ko', 'uz', 'ar'] as const
export type GuestLanguage = (typeof GUEST_LANGUAGES)[number]

const isGuestLanguage = (value: string | null): value is GuestLanguage =>
  (GUEST_LANGUAGES as readonly string[]).includes(value ?? '')

/** The guest language a language tag names (a phone's «ru-RU», Telegram's «kk»); null when the page has none.
 *  Kazakh is `kz` here, as in the app. */
export function languageOfTag(tag: string | null): GuestLanguage | null {
  const code = (tag ?? '').slice(0, 2).toLowerCase()
  if (code === 'kk') return 'kz'
  return code !== 'kz' && isGuestLanguage(code) ? code : null
}

/** A guest's page follows the phone, unlike the operator's app: someone picking a
 *  flat reads it in their own language. A pick on the page wins; a language the
 *  page has not got yet falls to English, which a tourist reads sooner than Russian. */
export function guestLanguage(saved: string | null, browser: string | null): GuestLanguage {
  if (isGuestLanguage(saved)) return saved
  return languageOfTag(browser) ?? 'en'
}

/** The language a guest's page opens in. In the guests' app: what the guest picked before, the language of
 *  their account (what the bot writes in), Telegram's, the browser's. Outside it `account` and `telegram`
 *  are null and this is `guestLanguage`. */
export function startLanguage(from: { saved: string | null; account: string | null; telegram: string | null; browser: string | null }): GuestLanguage {
  if (isGuestLanguage(from.saved)) return from.saved
  if (isGuestLanguage(from.account)) return from.account
  return languageOfTag(from.telegram) ?? guestLanguage(null, from.browser)
}

/** Text that reads on a button of the company's color: dark on a light one, white otherwise. */
export function onAccent(color: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!m) return '#ffffff'
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111827' : '#ffffff'
}

/** Day's violet, the cabinet's own (--color-accent): what a guest taps, when a company has no colour of its own. */
export const DEFAULT_ACCENT = '#7446c4'
/** The colours of Day's own pages, which no company signs. */
export const DAY_PALETTE = { '--accent': DEFAULT_ACCENT, '--on-accent': onAccent(DEFAULT_ACCENT), '--accent-press': 'var(--color-accent-hover)' } as CSSProperties
