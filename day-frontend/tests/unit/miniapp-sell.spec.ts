/**
 * Which nights or hours a new booking asks about: nights by calendar day, and an
 * hourly slot that survives a cleared field.
 */

import { expect, test } from '@playwright/test'
import { hourlyRange, nightsBetween } from '../../src/pages/miniapp/sell'

const day = (iso: string) => new Date(`${iso}T10:00:00`)

test('nights are counted by calendar day', () => {
  expect(nightsBetween(day('2026-10-16'), day('2026-10-18'))).toBe(2)
})

test.describe('hours', () => {
  test('a slot from a start time for a number of hours, past midnight too', () => {
    expect(hourlyRange('2026-10-12', '12:00', 2)).toEqual({
      checkIn: '2026-10-12T12:00:00',
      checkOut: '2026-10-12T14:00:00',
    })
    expect(hourlyRange('2026-10-12', '22:30', 3)).toEqual({
      checkIn: '2026-10-12T22:30:00',
      checkOut: '2026-10-13T01:30:00',
    })
  })
})

test('an empty or broken date gives no slot instead of crashing the app', () => {
  expect(hourlyRange('', '12:00', 2)).toBeNull()
  expect(hourlyRange('not-a-date', '12:00', 2)).toBeNull()
  expect(hourlyRange('2026-10-12', '', 2)).toBeNull()
})
