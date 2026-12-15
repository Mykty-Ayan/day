/** The search of the Mini App's lists of guests, kept apart from the component for fast refresh and tests. */

import type { Booking } from '../../types/booking'

/** Stays found by a part of the guest's name or phone, the nearest arrival first. */
export function searchStays<T extends Pick<Booking, 'check_in' | 'guest_name' | 'guest_phone'>>(stays: T[], query: string): T[] {
  const text = query.trim().toLowerCase()
  const digits = text.replace(/\D/g, '')
  return stays
    .filter(
      (stay) =>
        !text ||
        (stay.guest_name ?? '').toLowerCase().includes(text) ||
        (digits !== '' && (stay.guest_phone ?? '').replace(/\D/g, '').includes(digits)),
    )
    .sort((a, b) => a.check_in.localeCompare(b.check_in))
}
