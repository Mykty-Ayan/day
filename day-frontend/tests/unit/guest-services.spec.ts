/**
 * The services a guest picks on their booking page: each once, only what may be ordered,
 * the whole for the stay; and the server's refusal of one service told from other failures.
 */

import { expect, test } from '@playwright/test'
import type { GuestServiceOffer } from '../../src/api/public'
import { askedServices, chosenOffers, offersTotal, serviceRefusal, toggleChoice } from '../../src/lib/guest-services'

const offer = (id: string, total: number, available = true): GuestServiceOffer => ({
  id,
  name: id,
  description: null,
  photo_url: null,
  price: total,
  per_night: false,
  nights: 1,
  total,
  available,
  reason: available ? null : 'taken',
})

test('a tap picks a service, a second one puts it back', () => {
  expect(toggleChoice([], 'decor')).toEqual(['decor'])
  expect(toggleChoice(['decor', 'projector'], 'decor')).toEqual(['projector'])
})

test('only what may be ordered counts, in the page order, with its whole', () => {
  const offers = [offer('decor', 5000), offer('projector', 15000), offer('console', 39000, false)]
  const picked = chosenOffers(offers, ['console', 'projector', 'decor'])
  expect(picked.map((o) => o.id)).toEqual(['decor', 'projector'])
  expect(offersTotal(picked)).toBe(20000)
})

test('a booking asks for a ticked service taken meanwhile too: the server refuses, the guest is told', () => {
  const offers = [offer('decor', 5000), offer('projector', 15000, false)]
  expect(askedServices(offers, ['projector', 'decor'])).toEqual(['decor', 'projector'])
  // Gone from the company's list altogether: nothing to ask for.
  expect(askedServices(offers, ['cake'])).toEqual([])
})

test('a refusal of one service names it and why; any other failure is not one', () => {
  const failed = (status: number, detail: unknown) => ({ isAxiosError: true, response: { status, data: { detail } } })
  expect(
    serviceRefusal(failed(409, { code: 'service_unavailable', reason: 'taken', product_id: 'p1', message: 'Проектор is taken' })),
  ).toEqual({ productId: 'p1', reason: 'taken' })
  expect(serviceRefusal(failed(409, 'Services are not ordered for this booking'))).toBeNull()
  expect(serviceRefusal(failed(422, { code: 'service_unavailable' }))).toBeNull()
  expect(serviceRefusal(new Error('offline'))).toBeNull()
})
