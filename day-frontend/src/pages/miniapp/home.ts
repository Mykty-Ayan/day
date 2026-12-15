/** The home tab's arithmetic: which stays go under which heading, which one-tap
 *  step a row offers, and whom the "extend" picker lists. */

import type { Booking, TodayChecks } from '../../types/booking'
import type { CleaningTask } from '../../types/cleaning'
import { extendedCheckOut } from './booking-card'
import { owed } from './money'

export type HomeSections = {
  arrivals: Booking[]
  departures: Booking[]
  inHouse: Booking[]
  /** Stays ahead that are none of today's: today's arrivals are not listed twice. */
  later: Booking[]
}

export function homeSections(today: TodayChecks | undefined, upcoming: Booking[], now: Date): HomeSections {
  const arrivals = today?.check_ins ?? []
  const departures = today?.check_outs ?? []
  // An hourly guest leaving today stays under departures, not twice.
  const inHouse = (today?.in_house ?? []).filter((stay) => !departures.some((item) => item.id === stay.id))
  const shown = new Set([...arrivals, ...departures, ...inHouse].map((item) => item.id))
  const later = upcoming
    .filter((item) => item.status !== 'cancelled' && !shown.has(item.id) && new Date(item.check_in) > now)
    .sort((a, b) => a.check_in.localeCompare(b.check_in))
  return { arrivals, departures, inHouse, later }
}

export type RowStep = 'checkIn' | 'checkOut' | 'cleaning' | 'pay' | null

/** The one button a row carries. The server refuses to skip a status, so a
 *  pending arrival gets none: its card confirms it first. */
export function rowStep(booking: Booking, section: keyof HomeSections): RowStep {
  if (section === 'arrivals') return booking.status === 'confirmed' ? 'checkIn' : null
  if (section === 'departures') {
    if (booking.status === 'checked_in') return 'checkOut'
    return booking.status === 'cancelled' ? null : 'cleaning'
  }
  if (section === 'inHouse') return owed(booking) > 0 ? 'pay' : null
  return null
}

/** The state under a row's name: money still owed and a deposit not received are red, a settled stay green. */
export type RowTag = { tone: 'bad' | 'good'; debt: number; depositMissing: boolean }

export function rowTag(booking: Booking): RowTag | null {
  if (booking.status === 'cancelled') return null
  const debt = owed(booking)
  const depositMissing = (booking.deposit_owed ?? 0) > 0
  return { tone: debt > 0 || depositMissing ? 'bad' : 'good', debt, depositMissing }
}

/** Who can be extended: staying now or arriving today, once the booking is confirmed. */
export function extendCandidates(sections: HomeSections): Booking[] {
  return [...sections.inHouse, ...sections.arrivals].filter((item) => extendedCheckOut(item) !== null)
}

/** Which booking to change: every stay on home but the ones leaving today. */
export function editCandidates(sections: HomeSections): Booking[] {
  return [...sections.inHouse, ...sections.arrivals, ...sections.later].filter((item) => item.status !== 'cancelled')
}

/** The empty headings' sentences, in the order the headings stand. */
export function emptyKeys(sections: HomeSections): string[] {
  const keys: [keyof HomeSections, string][] = [
    ['arrivals', 'miniapp.home.noArrivals'],
    ['departures', 'miniapp.home.noDepartures'],
    ['inHouse', 'miniapp.home.noInHouse'],
    ['later', 'miniapp.home.noLater'],
  ]
  return keys.filter(([section]) => sections[section].length === 0).map(([, key]) => key)
}

/** The cleaning the check-out put on the flat, not started yet: a second one would clean the flat twice. */
export function cleaningOf(tasks: CleaningTask[], bookingId: string): CleaningTask | null {
  return tasks.find((task) => task.booking_id === bookingId && ['pending', 'assigned'].includes(task.status)) ?? null
}
