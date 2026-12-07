/**
 * The new booking's month calendar: weeks from Monday, the first tap is the
 * check-in and the next later day the check-out, and today's first start is
 * the coming hour.
 */

import { expect, test } from '@playwright/test'
import { dayRole, firstStart, monthCells, nowStart, pickDay } from '../../src/pages/miniapp/calendar'
import { toISODate } from '../../src/pages/miniapp/format'

test('a month starts on its weekday under Monday-first columns', () => {
  // 1 December 2026 is a Tuesday: one blank before it.
  const cells = monthCells(new Date(2026, 11, 15))
  expect(cells[0]).toBeNull()
  expect(toISODate(cells[1]!)).toBe('2026-12-01')
  expect(cells).toHaveLength(1 + 31)
  // 1 February 2027 is a Monday: no blank.
  expect(toISODate(monthCells(new Date(2027, 1, 1))[0]!)).toBe('2027-02-01')
})

test('the first tap is the check-in, a later day the check-out', () => {
  const start = pickDay({ from: '2026-12-07', to: '2026-12-08' }, '2026-12-10')
  expect(start).toEqual({ from: '2026-12-10', to: null })
  expect(pickDay(start, '2026-12-13')).toEqual({ from: '2026-12-10', to: '2026-12-13' })
})

test('a tap on the check-in day or before it starts over: no stay of zero nights', () => {
  const start = { from: '2026-12-10', to: null }
  expect(pickDay(start, '2026-12-10')).toEqual({ from: '2026-12-10', to: null })
  expect(pickDay(start, '2026-12-08')).toEqual({ from: '2026-12-08', to: null })
})

test('each day knows its place in the stay', () => {
  const stay = { from: '2026-12-10', to: '2026-12-12' }
  expect(dayRole(stay, '2026-12-10')).toBe('checkIn')
  expect(dayRole(stay, '2026-12-11')).toBe('inside')
  expect(dayRole(stay, '2026-12-12')).toBe('checkOut')
  expect(dayRole(stay, '2026-12-13')).toBeNull()
  expect(dayRole({ from: '2026-12-10', to: null }, '2026-12-11')).toBeNull()
})

test('the first start offered today is the next whole hour, on another day noon', () => {
  const now = new Date(2026, 11, 7, 15, 20)
  expect(firstStart('2026-12-07', now)).toBe('16:00')
  expect(firstStart('2026-12-08', now)).toBe('12:00')
  // Late in the evening it does not roll into tomorrow's hours.
  expect(firstStart('2026-12-07', new Date(2026, 11, 7, 23, 40))).toBe('23:00')
})

test('"Now" is the time to five minutes', () => {
  expect(nowStart(new Date(2026, 11, 7, 9, 7))).toBe('09:05')
})
