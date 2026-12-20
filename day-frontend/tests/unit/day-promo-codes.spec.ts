/**
 * Day's promo codes screen: which of the three states a code is in, and the «3 из 50» line.
 */

import { expect, test } from '@playwright/test'
import { dayCodeState, dayLabel, noParticipantsKey, totalLine } from '../../src/lib/day-promo-codes'

const say = (key: string, values?: Record<string, string | number>) => `${key}:${JSON.stringify(values)}`

test('a code is working, expired, used up or switched off; off wins over an old date', () => {
  const open = { uses: 3, max_uses: null }
  expect(dayCodeState({ is_active: true, book_until: null, ...open }, '2026-12-20')).toBe('working')
  expect(dayCodeState({ is_active: true, book_until: '2026-12-20', ...open }, '2026-12-20')).toBe('working')
  expect(dayCodeState({ is_active: true, book_until: '2026-12-19', ...open }, '2026-12-20')).toBe('expired')
  expect(dayCodeState({ is_active: false, book_until: '2026-12-19', ...open }, '2026-12-20')).toBe('off')
  expect(dayCodeState({ is_active: false, book_until: null, ...open }, '2026-12-20')).toBe('off')
})

test('a code whose bookings in all are taken is used up, not working', () => {
  expect(dayCodeState({ is_active: true, book_until: null, uses: 49, max_uses: 50 }, '2026-12-20')).toBe('working')
  expect(dayCodeState({ is_active: true, book_until: null, uses: 50, max_uses: 50 }, '2026-12-20')).toBe('usedUp')
  // The date and the switch still say more than the count.
  expect(dayCodeState({ is_active: true, book_until: '2026-12-19', uses: 50, max_uses: 50 }, '2026-12-20')).toBe('expired')
  expect(dayCodeState({ is_active: false, book_until: null, uses: 50, max_uses: 50 }, '2026-12-20')).toBe('off')
})

test('the total is a bare number without a limit and «uses of limit» with one', () => {
  expect(totalLine({ uses: 12, max_uses: null }, say)).toBe('12')
  expect(totalLine({ uses: 0, max_uses: null }, say)).toBe('0')
  expect(totalLine({ uses: 3, max_uses: 50 }, say)).toBe('admin.promo.totalOf:{"uses":3,"max":50}')
})

test('dates carry the year and follow the language', () => {
  expect(dayLabel('2027-01-31', 'ru')).toBe('31 янв. 2027')
  expect(dayLabel('2027-01-31', 'ru', true)).toBe('31 января 2027')
  expect(dayLabel('2027-01-31', 'en', true)).toBe('January 31, 2027')
})

test('the empty list of hosts says nobody agreed, or that the bookings are of hosts that left', () => {
  expect(noParticipantsKey(0, 0)).toBe('admin.promo.noParticipants')
  expect(noParticipantsKey(0, 2)).toBe('admin.promo.noParticipantsLeft')
  expect(noParticipantsKey(1, 2)).toBeNull()
})
