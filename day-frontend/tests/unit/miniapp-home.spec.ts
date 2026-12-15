/**
 * The home tab: each stay under one heading, the row's button is the one legal
 * next step, and the extend picker lists only whom it is for. "Guests owe" is
 * the money tab's sum: tests/e2e/miniapp-money.spec.ts.
 */

import { expect, test } from '@playwright/test'
import { cleaningOf, editCandidates, emptyKeys, extendCandidates, homeSections, rowStep, rowTag } from '../../src/pages/miniapp/home'
import type { CleaningTask } from '../../src/types/cleaning'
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

test('a row is red while money or the deposit is still to come, green once both are in', () => {
  expect(rowTag(stay('debt', { paid_amount: 10000, deposit_owed: 10000 }))).toEqual({ tone: 'bad', debt: 20000, depositMissing: true })
  expect(rowTag(stay('deposit', { deposit_owed: 10000 }))).toEqual({ tone: 'bad', debt: 0, depositMissing: true })
  // The minibar's tab is money owed too.
  expect(rowTag(stay('orders', { orders_due: 2500 }))).toEqual({ tone: 'bad', debt: 2500, depositMissing: false })
  expect(rowTag(stay('paid'))).toEqual({ tone: 'good', debt: 0, depositMissing: false })
  expect(rowTag(stay('cancelled', { status: 'cancelled', paid_amount: 0, deposit_owed: 10000 }))).toBeNull()
})

test('extending is for who is staying now or arriving today', () => {
  const sections = homeSections(
    // A pending booking does not grow until it is confirmed.
    today({ in_house: [stay('in', { status: 'checked_in' })], check_ins: [stay('arrives'), stay('pending', { status: 'pending' })] }),
    [stay('later', { check_in: '2026-12-10T14:00:00' })],
    NOW,
  )
  expect(extendCandidates(sections).map((item) => item.id)).toEqual(['in', 'arrives'])
})

test('any stay on home can be edited but the ones leaving today', () => {
  const sections = homeSections(
    today({
      in_house: [stay('in', { status: 'checked_in' })],
      check_ins: [stay('arrives'), stay('pending', { status: 'pending' })],
      check_outs: [stay('leaves', { status: 'checked_in' })],
    }),
    [stay('later', { check_in: '2026-12-10T14:00:00' }), stay('gone', { check_in: '2026-12-11T14:00:00', status: 'cancelled' })],
    NOW,
  )
  expect(editCandidates(sections).map((item) => item.id)).toEqual(['in', 'arrives', 'pending', 'later'])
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

test("the cleaning to give a maid is the check-out's own, not started yet", () => {
  const task = (id: string, booking_id: string | null, status: CleaningTask['status']) => ({ id, booking_id, status }) as CleaningTask
  expect(cleaningOf([task('other', 'b2', 'pending'), task('own', 'b1', 'pending')], 'b1')?.id).toBe('own')
  expect(cleaningOf([task('own', 'b1', 'assigned')], 'b1')?.id).toBe('own')
  // Cleaned already: a new one is put on the flat.
  expect(cleaningOf([task('done', 'b1', 'done'), task('busy', 'b1', 'in_progress')], 'b1')).toBeNull()
})
