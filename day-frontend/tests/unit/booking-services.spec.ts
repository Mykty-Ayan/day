/** The services a manager ticks on a booking: only what may be had counts, in the list's order. */

import { expect, test } from '@playwright/test'
import type { BookingServiceOffer } from '../../src/api/guest-orders'
import { pickedServices, servicesTotal } from '../../src/lib/booking-services'

const offer = (id: string, total: number, available = true): BookingServiceOffer => ({
  product_id: id, name: id, description: null, price: total, per_night: false, service_from: '2027-01-10',
  service_until: '2027-01-12', nights: 2, total, available, reason: available ? null : 'taken',
})

test('a taken service is not picked even when ticked', () => {
  const offers = [offer('a', 10000), offer('b', 7000, false), offer('c', 5000)]
  expect(pickedServices(offers, ['c', 'b', 'a']).map((o) => o.product_id)).toEqual(['a', 'c'])
})

test('the total is the sum of the picked ones, nothing for none', () => {
  const offers = [offer('a', 10000), offer('b', 7000)]
  expect(servicesTotal(pickedServices(offers, ['a', 'b']))).toBe(17000)
  expect(servicesTotal(pickedServices(offers, []))).toBe(0)
})
