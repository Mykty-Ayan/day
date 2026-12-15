import { listBookings } from '../../api/bookings'
import { periodRange, type MoneyPeriod } from './money'
import { readAllPages } from './tabs'

/** The money tab's stays for a period, every page. Home's "Guests owe" reads the
 *  same query, so both show one sum, and one request serves both. */
export function moneyBookingsQuery(period: MoneyPeriod, today: Date) {
  const range = periodRange(period, today)
  return {
    queryKey: ['miniapp', 'money', 'bookings', range.date_from],
    // Stays touching the month, every page: an hourly month passes a hundred, and
    // a total from the first page alone would say less is owed than is.
    queryFn: () => readAllPages((page) => listBookings({ ...range, per_page: 100, page })),
  }
}
