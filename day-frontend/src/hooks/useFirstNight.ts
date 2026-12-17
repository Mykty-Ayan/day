import { useQuery } from '@tanstack/react-query'
import { calculatePrice } from '../api/bookings'
import { nextDay, nightShare, nightsOf } from '../lib/stay-dates'
import type { Booking } from '../types/booking'

type Stay = Pick<
  Booking,
  'id' | 'property_id' | 'check_in' | 'check_out' | 'rental_mode' | 'total_price' | 'calculated_price' | 'adults_count' | 'children_count'
>

/** What the first night of a stay by the night costs: the flat's price for that night while
 *  today's prices still make the booking's price; otherwise (a price set by hand, or prices
 *  changed since) the booking's price shared for one night. Null for hours or a single night.
 *  While the prices are asked (`waiting`) it is that share in whole units: its button takes its
 *  room unseen, or, coming late, it would push the ones after it from under a tap. Whole, as a
 *  night's price is: «106.67» held more room than «100» took, and the row lost a line. */
export function useFirstNight(booking: Stay | null): { sum: number | null; waiting: boolean } {
  const nights = booking ? nightsOf(booking.check_in, booking.check_out) : 0
  const byNight = !!booking && booking.rental_mode !== 'hourly' && nights > 1
  const handPriced = !!booking && Number(booking.total_price) !== Number(booking.calculated_price)
  const quote = (checkOut: string | undefined, what: string) => ({
    // Everything the price depends on: a guest added on an open card reprices the night.
    queryKey: [
      'first-night',
      what,
      booking?.id,
      booking?.property_id,
      booking?.check_in,
      checkOut,
      booking?.rental_mode,
      booking?.adults_count,
      booking?.children_count,
    ],
    enabled: byNight && !handPriced,
    staleTime: 60_000,
    queryFn: () =>
      calculatePrice({
        property_id: booking!.property_id,
        check_in: booking!.check_in,
        check_out: checkOut!,
        adults_count: booking!.adults_count,
        children_count: booking!.children_count,
        rental_mode: booking!.rental_mode,
        booking_id: booking!.id,
      }),
  })
  const first = useQuery(quote(booking ? nextDay(booking.check_in) : undefined, 'night'))
  const whole = useQuery(quote(booking?.check_out, 'stay'))
  if (!byNight) return { sum: null, waiting: false }
  const share = nightShare(Number(booking!.total_price), nights)
  if (handPriced) return { sum: share, waiting: false }
  if (!first.data || !whole.data) {
    // One failed try is an answer: no room held for the retry.
    const waiting = first.failureCount === 0 && whole.failureCount === 0
    return { sum: waiting ? Math.round(share) : null, waiting }
  }
  // Prices changed since the booking: today's first night is not what was agreed.
  if (Math.abs(Number(whole.data.total) - Number(booking!.calculated_price)) >= 1) return { sum: share, waiting: false }
  return { sum: Number(first.data.total), waiting: false }
}
