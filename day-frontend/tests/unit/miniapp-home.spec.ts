/**
 * The home tab: each stay under one heading, the row's button is the one legal
 * next step, and the pickers list only whom the action is for.
 */

import { expect, test } from '@playwright/test'
import {
  emptyKeys,
  extendCandidates,
  homeDebt,
  homeSections,
  payCandidates,
  rowStep,
} from '../../src/pages/miniapp/home'
import { BAR_TABS } from '../../src/pages/miniapp/tabs'
import type { Booking, TodayChecks } from '../../src/types/booking'

const NOW = new Date('2026-12-06T10:00:00')

function stay(id: string, overrides: Partial<Booking> = {}): Booking {
  return {
    id,
    status: 'confirmed',
    check_in: '2026-12-06T14:00:00',
    check_out: '2026-12-08T12:00:00',
    total_price: 30000,
    paid_amount: 30000,
    ...overrides,
  } as Booking
}

function today(parts: Partial<TodayChecks>): TodayChecks {
  return { check_ins: [], check_outs: [], in_house: [], ...parts } as TodayChecks
}

test('a stay ahead is not listed again under today, and an hourly guest leaving today stays a departure', () => {
  const arriving = stay('arriving')
  const hourly = stay('hourly', { status: 'checked_in', check_in: '2026-12-06T08:00:00', check_out: '2026-12-06T11:00:00' })
  const sections = homeSections(
    today({ check_ins: [arriving], check_outs: [hourly], in_house: [hourly] }),
    [
      stay('far', { check_in: '2026-12-12T14:00:00' }),
      arriving,
      stay('near', { check_in: '2026-12-09T14:00:00' }),
      stay('gone', { status: 'cancelled', check_in: '2026-12-10T14:00:00' }),
    ],
    NOW,
  )
  expect(sections.inHouse).toEqual([])
  expect(sections.departures.map((item) => item.id)).toEqual(['hourly'])
  expect(sections.later.map((item) => item.id)).toEqual(['near', 'far'])
})

test('a row offers only the step the server accepts next', () => {
  expect(rowStep(stay('a'), 'arrivals')).toBe('checkIn')
  // A pending arrival is confirmed in its card first.
  expect(rowStep(stay('a', { status: 'pending' }), 'arrivals')).toBeNull()
  expect(rowStep(stay('d', { status: 'checked_in' }), 'departures')).toBe('checkOut')
  expect(rowStep(stay('d', { status: 'checked_out' }), 'departures')).toBe('cleaning')
  expect(rowStep(stay('h', { status: 'checked_in', paid_amount: 10000 }), 'inHouse')).toBe('pay')
  expect(rowStep(stay('h', { status: 'checked_in' }), 'inHouse')).toBeNull()
  expect(rowStep(stay('l', { paid_amount: 0 }), 'later')).toBeNull()
})

test('the debt counts each stay once, the minibar included', () => {
  const owing = stay('owing', { status: 'checked_in', paid_amount: 10000, orders_due: 2000 })
  const sections = homeSections(
    today({ in_house: [owing], check_ins: [stay('paid')] }),
    [owing, stay('later', { check_in: '2026-12-10T14:00:00', paid_amount: 0 })],
    NOW,
  )
  expect(homeDebt(sections)).toBe(20000 + 2000 + 30000)
  expect(payCandidates(sections).map((item) => item.id)).toEqual(['owing', 'later'])
})

test('extending is for who is staying now or arriving today', () => {
  const sections = homeSections(
    today({ in_house: [stay('in', { status: 'checked_in' })], check_ins: [stay('arrives')] }),
    [stay('later', { check_in: '2026-12-10T14:00:00' })],
    NOW,
  )
  expect(extendCandidates(sections).map((item) => item.id)).toEqual(['in', 'arrives'])
})

test('the empty headings collapse into sentences in heading order', () => {
  const sections = homeSections(today({ check_ins: [stay('a')] }), [], NOW)
  expect(emptyKeys(sections)).toEqual([
    'miniapp.home.noDepartures',
    'miniapp.home.noInHouse',
    'miniapp.home.noLater',
  ])
})

test('the bottom bar holds home, bookings and flats', () => {
  expect(BAR_TABS).toEqual(['today', 'bookings', 'units'])
})
