/** The rules of the promo codes screen, kept apart from the page so they can be tested. They repeat
 *  PromoCode.check() of the backend: the server stays the judge, the form says what is wrong sooner. */

import { isAxiosError } from 'axios'
import type { PromoCode, PromoCodeChange, PromoCodeInput } from '../api/promo-codes'
import { plainAmount } from './expenses'

export type { PromoCode }

const MAX_PERCENT = 50
const MAX_NIGHTS = 365
const MAX_USES = 2_147_483_647
/** The ceiling of a money column on the server. */
const MAX_MONEY = 9_999_999_999.99

// Letters of any alphabet and digits; "-" and "_" only inside.
const CODE = /^[\p{L}\p{N}](?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?$/u

export interface PromoForm {
  code: string
  kind: 'percent' | 'fixed'
  value: string
  /** '' for none, as the other dates. */
  book_until: string
  stay_from: string
  stay_until: string
  min_nights: string
  /** '' for no limit. */
  max_uses: string
  once_per_guest: boolean
  calendar_nights: boolean
}

export type PromoField = 'code' | 'value' | 'stay_until' | 'min_nights' | 'max_uses'

/** The form's fields that are wrong, each with the translation key of what is wrong. */
export type PromoErrors = Partial<Record<PromoField, string>>

export const emptyPromoForm = (): PromoForm => ({
  code: '',
  kind: 'percent',
  value: '',
  book_until: '',
  stay_from: '',
  stay_until: '',
  min_nights: '1',
  max_uses: '',
  once_per_guest: false,
  calendar_nights: false,
})

/** "10.00" as the host reads it: "10", and "12.50" as "12.5". */
const trimmed = (decimal: string) => String(Number(decimal))

export function promoFormOf(p: PromoCode): PromoForm {
  const percent = p.discount_percent !== null
  return {
    code: p.code,
    kind: percent ? 'percent' : 'fixed',
    value: trimmed((percent ? p.discount_percent : p.discount_fixed) ?? '0'),
    book_until: p.book_until ?? '',
    stay_from: p.stay_from ?? '',
    stay_until: p.stay_until ?? '',
    min_nights: String(p.min_nights),
    max_uses: p.max_uses === null ? '' : String(p.max_uses),
    once_per_guest: p.once_per_guest,
    calendar_nights: p.calendar_nights,
  }
}

/** The form the server keeps a code in: no edge spaces, one case. */
export const normaliseCode = (raw: string) => raw.normalize('NFC').trim().toUpperCase()

/** An amount kept to the tiyn, as the server does; null when it is not one. */
function amountOf(value: string): number | null {
  const plain = plainAmount(value)
  return /^\d+(\.\d{1,2})?$/.test(plain) ? Number(plain) : null
}

/** What is wrong with the form, field by field. `codeIsTyped`: a new code is checked, an old one is fixed. */
export function promoFormErrors(form: PromoForm, codeIsTyped: boolean): PromoErrors {
  const errors: PromoErrors = {}
  if (codeIsTyped) {
    const code = normaliseCode(form.code)
    if (code.length < 3 || code.length > 32 || !CODE.test(code)) errors.code = 'promoCodes.errors.code'
  }
  const amount = amountOf(form.value)
  if (form.kind === 'percent') {
    if (amount === null || amount <= 0 || amount > MAX_PERCENT) errors.value = 'promoCodes.errors.percent'
  } else if (amount === null || amount <= 0 || amount > MAX_MONEY) {
    errors.value = 'promoCodes.errors.sum'
  }
  if (form.stay_from && form.stay_until && form.stay_from > form.stay_until) errors.stay_until = 'promoCodes.errors.period'
  const nights = form.min_nights.trim()
  if (!/^\d{1,3}$/.test(nights) || Number(nights) < 1 || Number(nights) > MAX_NIGHTS) {
    errors.min_nights = 'promoCodes.errors.minNights'
  }
  const uses = form.max_uses.trim()
  if (uses && (!/^\d{1,10}$/.test(uses) || Number(uses) < 1 || Number(uses) > MAX_USES)) {
    errors.max_uses = 'promoCodes.errors.maxUses'
  }
  return errors
}

/** The change of a code, or with `withCode` a new code. Both kinds of discount are sent, the unused one as
 *  null: a change from a percent to a sum clears the percent. A date or a limit emptied goes as null. */
export function promoBody(form: PromoForm, withCode: true): PromoCodeInput
export function promoBody(form: PromoForm, withCode: false): PromoCodeChange
export function promoBody(form: PromoForm, withCode: boolean): PromoCodeInput | PromoCodeChange {
  const value = String(Number(plainAmount(form.value)))
  const change: PromoCodeChange = {
    discount_percent: form.kind === 'percent' ? value : null,
    discount_fixed: form.kind === 'fixed' ? value : null,
    book_until: form.book_until || null,
    stay_from: form.stay_from || null,
    stay_until: form.stay_until || null,
    min_nights: Number(form.min_nights.trim()),
    max_uses: form.max_uses.trim() ? Number(form.max_uses.trim()) : null,
    once_per_guest: form.once_per_guest,
    calendar_nights: form.calendar_nights,
  }
  return withCode ? { code: normaliseCode(form.code), ...change } : change
}

/** "−10 %" or "−5 000 ₸": what a code takes off. */
export function discountLabel(p: PromoCode, money: (value: string) => string, language: string): string {
  if (p.discount_percent !== null) {
    const percent = new Intl.NumberFormat(language === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 2 }).format(
      Number(p.discount_percent),
    )
    return `−${percent} %`
  }
  return `−${money(p.discount_fixed ?? '0')}`
}

/** The conditions that are set, in one line: book until, nights from–to, calendar prices too, from N nights,
 *  once per guest. The limit is in usesLine. `say` turns a key and its values into words; `day` writes a date. */
export function conditionsLine(
  p: PromoCode,
  say: (key: string, values?: Record<string, string | number>) => string,
  day: (iso: string) => string,
): string {
  const parts: string[] = []
  if (p.book_until) parts.push(say('promoCodes.cond.bookUntil', { date: day(p.book_until) }))
  if (p.stay_from && p.stay_until) {
    parts.push(say('promoCodes.cond.stayBetween', { from: day(p.stay_from), to: day(p.stay_until) }))
  } else if (p.stay_from) {
    parts.push(say('promoCodes.cond.stayFrom', { date: day(p.stay_from) }))
  } else if (p.stay_until) {
    parts.push(say('promoCodes.cond.stayUntil', { date: day(p.stay_until) }))
  }
  if (p.calendar_nights) parts.push(say('promoCodes.cond.calendarNights'))
  if (p.min_nights > 1) parts.push(say('promoCodes.cond.minNights', { count: p.min_nights }))
  if (p.once_per_guest) parts.push(say('promoCodes.cond.oncePerGuest'))
  return parts.join(' · ')
}

/** The last day to book has passed. `today` is the company's own day, "YYYY-MM-DD"; null while it is
 *  unknown, when nothing is called expired. A code switched off is off, not expired. */
export function isExpired(p: Pick<PromoCode, 'book_until' | 'is_active'>, today: string | null): boolean {
  return p.is_active && p.book_until !== null && today !== null && p.book_until < today
}

/** Every booking the limit allows is made. A code switched off is off, not used up. */
export function isUsedUp(p: Pick<PromoCode, 'max_uses' | 'uses' | 'is_active'>): boolean {
  return p.is_active && p.max_uses !== null && p.uses >= p.max_uses
}

/** "3 брони", with a limit "3 из 20 броней"; nothing for none and no limit. */
export function usesLine(
  p: Pick<PromoCode, 'max_uses' | 'uses'>,
  say: (key: string, values?: Record<string, string | number>) => string,
): string {
  if (p.max_uses !== null) return say('promoCodes.usesOf', { uses: p.uses, count: p.max_uses })
  return p.uses > 0 ? say('promoCodes.uses', { count: p.uses }) : ''
}

/** The server's status of a refused save, to tell "the code is taken" from the rest. */
export function savedStatus(error: unknown): number | null {
  return isAxiosError(error) ? (error.response?.status ?? null) : null
}
