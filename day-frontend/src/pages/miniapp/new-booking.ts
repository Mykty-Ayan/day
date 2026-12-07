/** The sums behind a new booking's first two steps, kept apart so they can be tested. */

import type { AvailableProperty, BusyProperty } from '../../api/miniapp'
import type { BookingSource } from '../../types/booking'

/** Where a guest comes from, in the order the mockup asks. */
export const SOURCES: BookingSource[] = ['direct', 'site', 'booking', 'airbnb', 'other']

/** What is sold by the hour, short of the night: the company's tariffs. */
export const HOUR_TARIFFS = [
  { tariff: '3h', hours: 3, label: 'tariffs.h3' },
  { tariff: '6h', hours: 6, label: 'tariffs.h6' },
] as const

export type HourTariff = (typeof HOUR_TARIFFS)[number]['tariff']

export type FlatRow = { free: true; id: string; flat: AvailableProperty } | { free: false; id: string; flat: BusyProperty }

const placeOf = (flat: { position?: number | null; internal_name: string }) =>
  [flat.position ?? Number.MAX_SAFE_INTEGER, flat.internal_name] as const

/** Every flat sold that way, free and busy together, as the company ordered them. */
export function flatRows(free: AvailableProperty[], busy: BusyProperty[]): FlatRow[] {
  const rows: FlatRow[] = [
    ...free.map((flat) => ({ free: true as const, id: flat.property_id, flat })),
    ...busy.map((flat) => ({ free: false as const, id: flat.property_id, flat })),
  ]
  return rows.sort((a, b) => {
    const [aAt, aName] = placeOf(a.flat)
    const [bAt, bName] = placeOf(b.flat)
    return aAt - bAt || aName.localeCompare(bName, undefined, { numeric: true })
  })
}

/** The price on a tariff's chip: the one every free flat sells it for, or none
 *  while the flats' prices differ. */
export function chipPrice(free: AvailableProperty[], tariff: HourTariff): number | null {
  const prices = new Set(free.filter((flat) => flat.tariff === tariff && flat.total_price !== null).map((flat) => flat.total_price))
  return prices.size === 1 ? [...prices][0] : null
}

/** "27 000 ₸ a night" under a flat: the stay's price over its nights. */
export function perNight(total: number, nights: number): number {
  return Math.round(total / Math.max(1, nights))
}

/** The end of a stay by the hour, on the clock: past midnight it reads as the next day's hour. */
export function endTime(start: string, hours: number): string {
  const [hour, minute] = start.split(':').map(Number)
  return `${String((hour + hours) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
