/**
 * A new booking's step 2 lists every flat sold that way, free and busy together
 * in the company's order; a tariff chip carries a price only while the flats
 * agree on one; a stay by the hour ends on the clock, past midnight too.
 */

import { expect, test } from '@playwright/test'
import type { AvailableProperty, BusyProperty } from '../../src/api/miniapp'
import { chipPrice, endTime, flatRows, perNight } from '../../src/pages/miniapp/new-booking'

const free = (internal_name: string, extra: Partial<AvailableProperty> = {}): AvailableProperty => ({
  property_id: `free-${internal_name}`,
  name: internal_name,
  internal_name,
  rental_mode: 'daily',
  rooms: 1,
  beds: 1,
  max_guests: 2,
  bathrooms: 1,
  total_price: 54000,
  price_error: null,
  ...extra,
})
const busy = (internal_name: string, position: number | null = null): BusyProperty => ({
  property_id: `busy-${internal_name}`,
  name: internal_name,
  internal_name,
  position,
  busy_until: '2026-12-07T12:00:00',
})

test('free and busy flats come together, in the company order, then by number', () => {
  const rows = flatRows([free('104', { position: 4 }), free('66', { position: 3 }), free('89', { position: 0 })], [
    busy('28', 2),
    busy('4', 1),
    busy('7'),
  ])
  expect(rows.map((row) => [row.flat.internal_name, row.free])).toEqual([
    ['89', true],
    ['4', false],
    ['28', false],
    ['66', true],
    ['104', true],
    ['7', false],
  ])
})

test('a tariff chip shows the price the free flats agree on, and none while they differ', () => {
  const three = (price: number | null) => free(String(price), { tariff: '3h', total_price: price })
  expect(chipPrice([three(9000), three(9000), three(null)], '3h')).toBe(9000)
  expect(chipPrice([three(9000), three(10000)], '3h')).toBeNull()
  // A late start sells the night, not the hours asked.
  expect(chipPrice([free('n', { tariff: 'night', total_price: 15000 })], '3h')).toBeNull()
  expect(chipPrice([], '6h')).toBeNull()
})

test('the hours end on the clock, and a night is the stay over its nights', () => {
  expect(endTime('16:40', 3)).toBe('19:40')
  expect(endTime('22:15', 6)).toBe('04:15')
  expect(perNight(54000, 2)).toBe(27000)
  expect(perNight(20000, 0)).toBe(20000)
})
