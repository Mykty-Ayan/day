/** Which tab the Mini App shows, kept in the address so a reload or a link from a
 *  bot notice (`?tab=bookings`) lands on the same screen. */

import type { PaginatedResponse } from '../../types/property'
import type { Booking, BookingFilters } from '../../types/booking'
import { addDays, toISODate } from './format'

// Only home, bookings and flats sit in the bottom bar. The rest open from the home
// tab or the header and keep their address, so a bot notice still lands on them.
export const TABS = ['today', 'bookings', 'sell', 'units', 'money', 'ask', 'orders'] as const
export type Tab = (typeof TABS)[number]
export const BAR_TABS = ['today', 'bookings', 'units'] as const satisfies readonly Tab[]

export function tabFromSearch(search: string): Tab {
  // A bot notice about a guest's order opens the orders.
  if (new URLSearchParams(search).get('order')) return 'orders'
  const value = new URLSearchParams(search).get('tab')
  return (TABS as readonly string[]).includes(value ?? '') ? (value as Tab) : 'today'
}

/** The same address with another tab; the other parameters stay. */
export function searchWithTab(search: string, tab: Tab): string {
  const params = new URLSearchParams(search)
  // The order a notice pointed at is left behind with its tab.
  if (tab !== 'orders') params.delete('order')
  if (tab === 'today') params.delete('tab')
  else params.set('tab', tab)
  const next = params.toString()
  return next ? `?${next}` : ''
}

export type BookingSegment = 'upcoming' | 'past' | 'cancelled'

// Upcoming is read whole and sorted here: the server sorts newest first, which would
// page from the far end of the calendar. A search drops the window's far end, so a
// booking two months ahead is found by its guest.
export const UPCOMING_WINDOW_DAYS = 30
export const PAGE_SIZE = 30
const WINDOW_PAGE = 100
// A ceiling, not a design: ten pages are a thousand bookings in a month, far past a
// subletter's flats. Past it the list says less than there is.
const MAX_WINDOW_PAGES = 10

export function segmentFilters(
  segment: BookingSegment,
  today: Date,
  search: string,
  page = 1,
  propertyId = '',
): BookingFilters {
  const query = search.trim()
  const base: BookingFilters = { search: query || undefined, property_id: propertyId || undefined }
  if (segment === 'upcoming') {
    const until = query ? undefined : toISODate(addDays(today, UPCOMING_WINDOW_DAYS))
    return { ...base, date_from: toISODate(today), date_to: until, per_page: WINDOW_PAGE, page }
  }
  // Today keeps an hourly stay that ended this morning; segmentItems then keeps only
  // what has ended.
  if (segment === 'past') return { ...base, date_to: toISODate(today), per_page: PAGE_SIZE, page }
  return { ...base, status: 'cancelled', per_page: PAGE_SIZE, page }
}

/** Every page of a list, in order, up to the ceiling. */
export async function readAllPages<T>(read: (page: number) => Promise<PaginatedResponse<T>>): Promise<T[]> {
  const items: T[] = []
  for (let page = 1; page <= MAX_WINDOW_PAGES; page++) {
    const answer = await read(page)
    items.push(...answer.items)
    if (answer.page >= answer.pages) break
  }
  return items
}

export function owes(booking: Booking): boolean {
  return booking.total_price - (booking.paid_amount ?? 0) > 0 || (booking.orders_due ?? 0) > 0
}

/** What the server's date window lets through but the segment does not mean:
 *  a stay that ends today is past once the guest left, not upcoming. */
export function segmentItems(segment: BookingSegment, items: Booking[], now: Date, unpaidOnly: boolean): Booking[] {
  const at = now.getTime()
  const kept = items.filter((booking) => {
    // A cancelled booking owes nothing; the chip is hidden there and does not apply.
    if (segment === 'cancelled') return booking.status === 'cancelled'
    if (unpaidOnly && !owes(booking)) return false
    if (booking.status === 'cancelled') return false
    const leaves = new Date(booking.check_out).getTime()
    return segment === 'upcoming' ? leaves > at : leaves <= at
  })
  if (segment === 'upcoming') kept.sort((a, b) => a.check_in.localeCompare(b.check_in))
  return kept
}
