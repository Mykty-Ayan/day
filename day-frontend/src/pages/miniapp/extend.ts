/**
 * What "Extend" offers, as the mockup draws it: one to three more nights (or
 * hours, for a booking by the hour), the new check-out, what it adds to the
 * price, and the stay that stands in the way. Kept free of React for tests.
 */

import { handPriceAfter } from '../../lib/booking-dates'
import type { Booking } from '../../types/booking'

export const EXTEND_STEPS = [1, 2, 3] as const

/** The stay the extension would run into: the first one in the flat that starts
 *  before the new check-out and ends after the current one. Not this booking,
 *  not a cancelled one. */
export function extendClash<T extends Pick<Booking, 'id' | 'status' | 'check_in' | 'check_out'>>(
  booking: Pick<Booking, 'id' | 'check_out'>,
  target: string,
  others: T[],
): T | null {
  return (
    others
      .filter((other) => other.id !== booking.id && other.status !== 'cancelled')
      .filter((other) => other.check_in < target && other.check_out > booking.check_out)
      .sort((a, b) => a.check_in.localeCompare(b.check_in))[0] ?? null
  )
}

/** Whether the price was set by hand: the server keeps such a price when the dates move. */
export const pricedByHand = (booking: Pick<Booking, 'total_price' | 'calculated_price'>) =>
  Number(booking.total_price) !== Number(booking.calculated_price)

/** What the extension adds and the new total. A system price becomes the quote for the
 *  whole new stay; to a price set by hand goes what the tariff asks for the added time
 *  (the quote over `before`, the quote for the stay as it is), as in the cabinet.
 *  Null while a quote is not known. */
export function extendPrice(
  booking: Pick<Booking, 'total_price' | 'calculated_price'>,
  quote: number | null,
  before: number | null,
): { extra: number; total: number } | null {
  if (quote === null) return null
  const saved = Number(booking.total_price)
  if (!pricedByHand(booking)) return { extra: Math.max(0, quote - saved), total: quote }
  if (before === null) return null
  const total = Math.max(saved, handPriceAfter(saved, before, quote))
  return { extra: total - saved, total }
}
