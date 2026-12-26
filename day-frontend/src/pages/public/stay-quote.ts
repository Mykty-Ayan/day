import { useQuery } from '@tanstack/react-query'
import { getStayQuote, type PublicStay } from '../../api/public'

/** What the picked nights cost these guests, as the booking will: extra guests, discounts, a host's code.
 *  Undefined until it is known. The booking's window asks the same question and finds this answer. */
export function useStayQuote(stay: Pick<PublicStay, 'code' | 'company'>, checkIn: string | null | false, checkOut: string | null | false, guests: number, promo: string | null) {
  return useQuery({
    queryKey: ['stay-quote', stay.code, checkIn, checkOut, guests, promo, null],
    queryFn: () => getStayQuote(stay.code, checkIn as string, checkOut as string, guests, promo),
    enabled: Boolean(checkIn && checkOut && stay.company),
    retry: 1,
  }).data
}
