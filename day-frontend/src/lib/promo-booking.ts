/** A promo code on a booking made by hand, in the cabinet and the Mini App alike: what the price says
 *  of a code typed, why one is refused, and what a booking's code does to its bill. */

import { isAxiosError } from 'axios'
import type { Booking, PriceCalculation, PromoRefusal } from '../types/booking'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** A code the server refused, and the nights it needs with "min_nights". */
export interface PromoRefused {
  reason: PromoRefusal
  minNights: number | null
}

/** Why a booking was refused for its code (422, code "promo_refused"); null for any other error. */
export function promoRefused(error: unknown): PromoRefused | null {
  if (!isAxiosError(error) || error.response?.status !== 422) return null
  const detail = (error.response.data as { detail?: unknown } | undefined)?.detail
  if (typeof detail !== 'object' || detail === null) return null
  const { code, reason, min_nights } = detail as { code?: unknown; reason?: unknown; min_nights?: unknown }
  if (code !== 'promo_refused' || typeof reason !== 'string') return null
  return { reason: reason as PromoRefusal, minNights: typeof min_nights === 'number' ? min_nights : null }
}

/** The refusal of a booking made by hand while the form still holds the very booking refused; else none. */
export function standingRefusal<T>(refusal: { payload: T; refused: PromoRefused } | null, payload: T): PromoRefused | null {
  return refusal && JSON.stringify(refusal.payload) === JSON.stringify(payload) ? refusal.refused : null
}

/** The code the price request carries: the typed one, none while the save refused it. The price request never
 *  judges a guest's phone, so it would go on telling a discount the booking cannot get. */
export function promoCodeAsked(typed: string, standing: PromoRefused | null): string {
  return standing ? '' : typed
}

/** What the price asked with a code says of it: taken, refused, or beaten by the long-stay discount
 *  (no mistake: the booking is made, the code is not spent). Null when no code was asked. */
export type PromoQuote =
  | { kind: 'taken'; amount: number; friend?: true; day?: true }
  | { kind: 'longStay' }
  | { kind: 'refused'; refused: PromoRefused }

export function promoQuote(price: PriceCalculation | undefined): PromoQuote | null {
  if (!price) return null
  if (price.promo_refusal === 'long_stay') return { kind: 'longStay' }
  if (price.promo_refusal) {
    return { kind: 'refused', refused: { reason: price.promo_refusal, minNights: price.promo_min_nights ?? null } }
  }
  const amount = Number(price.promo_discount ?? 0)
  if (amount <= 0) return null
  if (price.promo_kind === 'friend') return { kind: 'taken', amount, friend: true }
  return price.promo_kind === 'day' ? { kind: 'taken', amount, day: true } : { kind: 'taken', amount }
}

/** The price line of a code taken: the host's code by its name, a Day code with Day's name, a guest's personal code as an invitation. */
export function promoTakenLabel(quote: { friend?: true; day?: true }, code: string, t: Translate): string {
  if (quote.friend) return t('bookings.promo.friendLine')
  return t(quote.day ? 'bookings.promo.dayLine' : 'bookings.promo.line', { code })
}

/** Why a code takes nothing, in words. */
export function promoRefusedText(refused: PromoRefused, t: Translate): string {
  return t(`bookings.promo.refused.${refused.reason}`, { count: refused.minNights ?? 0 })
}

/** What a booking's code does to its bill: the discount it takes; nothing for these nights; or the
 *  price is the host's own (typed by hand), so the code is only recorded. Null without a code.
 *  `friend`: a guest's personal code, told as an invitation and never by the code. */
export type PromoBill = (
  | { kind: 'discount'; code: string; amount: number }
  | { kind: 'none'; code: string }
  | { kind: 'own'; code: string }
) & { friend?: true; reward?: true; day?: true }

export function promoBill(
  booking: Pick<Booking, 'promo_code' | 'promo_kind' | 'promo_discount' | 'total_price' | 'calculated_price'>,
): PromoBill | null {
  // The guest's discount for friends names no code: its kind is all the booking keeps of it.
  const reward = booking.promo_kind === 'reward'
  const code = booking.promo_code ?? ''
  if (!code && !reward) return null
  const friend =
    booking.promo_kind === 'friend'
      ? { friend: true as const }
      : reward
        ? { reward: true as const }
        : booking.promo_kind === 'day'
          ? { day: true as const }
          : {}
  // As everywhere: a total a tiyn off Day's is still Day's.
  if (Math.abs(Number(booking.total_price) - Number(booking.calculated_price)) >= 1) return { kind: 'own', code, ...friend }
  const amount = Number(booking.promo_discount ?? 0)
  return amount > 0 ? { kind: 'discount', code, amount, ...friend } : { kind: 'none', code, ...friend }
}

/** The bill's line as a label and a value ("Промокод LETO", "По приглашению" or "За приглашённых друзей" · "−6 000 ₸"), and as one sentence. */
export function promoBillWords(bill: PromoBill, t: Translate, money: (value: number) => string) {
  const label = bill.friend
    ? t('bookings.promo.friendLine')
    : bill.reward
      ? t('bookings.promo.rewardLine')
      : t(bill.day ? 'bookings.promo.dayLine' : 'bookings.promo.line', { code: bill.code })
  const value = bill.kind === 'discount' ? `−${money(bill.amount)}` : bill.kind === 'none' ? t('bookings.promo.noNights') : ''
  const sentence = bill.kind === 'none' ? `${label}, ${value}` : [label, value].filter(Boolean).join(' ')
  return { label, value, sentence }
}
