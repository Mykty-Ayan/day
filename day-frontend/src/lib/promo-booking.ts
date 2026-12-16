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

/** What the price asked with a code says of it: taken, refused, or beaten by the long-stay discount
 *  (no mistake: the booking is made, the code is not spent). Null when no code was asked. */
export type PromoQuote =
  | { kind: 'taken'; amount: number }
  | { kind: 'longStay' }
  | { kind: 'refused'; refused: PromoRefused }

export function promoQuote(price: PriceCalculation | undefined): PromoQuote | null {
  if (!price) return null
  if (price.promo_refusal === 'long_stay') return { kind: 'longStay' }
  if (price.promo_refusal) {
    return { kind: 'refused', refused: { reason: price.promo_refusal, minNights: price.promo_min_nights ?? null } }
  }
  const amount = Number(price.promo_discount ?? 0)
  return amount > 0 ? { kind: 'taken', amount } : null
}

/** Why a code takes nothing, in words. */
export function promoRefusedText(refused: PromoRefused, t: Translate): string {
  return t(`bookings.promo.refused.${refused.reason}`, { count: refused.minNights ?? 0 })
}

/** What a booking's code does to its bill: the discount it takes; nothing for these nights; or the
 *  price is the host's own (typed by hand), so the code is only recorded. Null without a code. */
export type PromoBill =
  | { kind: 'discount'; code: string; amount: number }
  | { kind: 'none'; code: string }
  | { kind: 'own'; code: string }

export function promoBill(
  booking: Pick<Booking, 'promo_code' | 'promo_discount' | 'total_price' | 'calculated_price'>,
): PromoBill | null {
  const code = booking.promo_code
  if (!code) return null
  // As everywhere: a total a tiyn off Day's is still Day's.
  if (Math.abs(Number(booking.total_price) - Number(booking.calculated_price)) >= 1) return { kind: 'own', code }
  const amount = Number(booking.promo_discount ?? 0)
  return amount > 0 ? { kind: 'discount', code, amount } : { kind: 'none', code }
}

/** The bill's line as a label and a value ("Промокод LETO" · "−6 000 ₸"), and as one sentence. */
export function promoBillWords(bill: PromoBill, t: Translate, money: (value: number) => string) {
  const label = t('bookings.promo.line', { code: bill.code })
  const value = bill.kind === 'discount' ? `−${money(bill.amount)}` : bill.kind === 'none' ? t('bookings.promo.noNights') : ''
  const sentence = bill.kind === 'none' ? `${label}, ${value}` : [label, value].filter(Boolean).join(' ')
  return { label, value, sentence }
}
