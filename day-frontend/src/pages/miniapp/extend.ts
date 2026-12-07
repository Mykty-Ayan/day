/**
 * What "Extend" offers, as the mockup draws it: one to three more nights (or
 * hours, for a booking by the hour), the new check-out, what it adds to the
 * price, and the stay that stands in the way. Kept free of React for tests.
 */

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

/** What the extension adds and the new total. A price set by hand stays as it
 *  is (the server keeps it), so nothing is added; a system price becomes the
 *  quote for the whole new stay. Null while the quote is not known. */
export function extendPrice(
  booking: Pick<Booking, 'total_price' | 'calculated_price'>,
  quote: number | null,
): { extra: number; total: number; manual: boolean } | null {
  const total = Number(booking.total_price)
  if (total !== Number(booking.calculated_price)) return { extra: 0, total, manual: true }
  if (quote === null) return null
  return { extra: Math.max(0, quote - total), total: quote, manual: false }
}
