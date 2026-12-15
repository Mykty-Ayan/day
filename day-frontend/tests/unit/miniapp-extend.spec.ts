/**
 * "Extend" in the Mini App: the stay in the way, and what the extension adds to
 * the price, as the server will count it.
 */

import { expect, test } from '@playwright/test'
import { extendClash, extendPrice } from '../../src/pages/miniapp/extend'
import type { BookingStatus } from '../../src/types/booking'

const stay = (id: string, check_in: string, check_out: string, status: BookingStatus = 'confirmed') => ({ id, check_in, check_out, status })

test('the first stay that starts before the new check-out stands in the way; one that starts after does not', () => {
  const mine = { id: 'me', check_out: '2026-12-06T12:00:00' }
  const others = [
    stay('me', '2026-12-04T14:00:00', '2026-12-06T12:00:00'),
    stay('later', '2026-12-09T14:00:00', '2026-12-10T12:00:00'),
    stay('next', '2026-12-07T14:00:00', '2026-12-08T12:00:00'),
    stay('gone', '2026-12-06T14:00:00', '2026-12-07T12:00:00', 'cancelled'),
    stay('before', '2026-12-01T14:00:00', '2026-12-04T12:00:00'),
  ]
  // +1 night: out on the 7th at noon, the next guest comes at 14:00 the same day.
  expect(extendClash(mine, '2026-12-07T12:00:00', others)).toBeNull()
  expect(extendClash(mine, '2026-12-08T12:00:00', others)?.id).toBe('next')
  expect(extendClash(mine, '2026-12-10T12:00:00', others)?.id).toBe('next')
})

test('a system price grows to the quote; a hand-set one stays, and nothing is added', () => {
  expect(extendPrice({ total_price: 75000, calculated_price: 75000 }, 100000)).toEqual({ extra: 25000, total: 100000, manual: false })
  expect(extendPrice({ total_price: 75000, calculated_price: 75000 }, null)).toBeNull()
  expect(extendPrice({ total_price: 60000, calculated_price: 75000 }, 100000)).toEqual({ extra: 0, total: 60000, manual: true })
})
