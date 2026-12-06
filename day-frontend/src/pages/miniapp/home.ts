/** The home tab's arithmetic: which stays go under which heading, which one-tap
 *  step a row offers, and whom the "pay" and "extend" pickers list. */

import type { Booking, TodayChecks } from '../../types/booking'
import { debts, owed } from './money'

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

/** Every stay on the home tab once, cancelled ones left out. */
export function homeStays(sections: HomeSections): Booking[] {
  const seen = new Map<string, Booking>()
  for (const item of [...sections.arrivals, ...sections.departures, ...sections.inHouse, ...sections.later]) {
    if (item.status !== 'cancelled') seen.set(item.id, item)
  }
  return [...seen.values()]
}

/** What the guests on the home tab still owe, the minibar included. */
export function homeDebt(sections: HomeSections): number {
  return debts(homeStays(sections)).total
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

/** Who can pay: every stay on the home tab with money still to take. */
export function payCandidates(sections: HomeSections): Booking[] {
  return debts(homeStays(sections)).items
}

/** Who can be extended: staying now or arriving today. */
export function extendCandidates(sections: HomeSections): Booking[] {
  return [...sections.inHouse, ...sections.arrivals].filter((item) => item.status !== 'cancelled')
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
