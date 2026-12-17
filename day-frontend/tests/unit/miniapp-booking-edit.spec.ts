/**
 * The Mini App's booking edit sends only what changed: an untouched field must
 * not reach the server, or a save would reprice a stay nobody moved.
 */

import { expect, test } from '@playwright/test'
import { editClash, editPatch, formFromBooking } from '../../src/pages/miniapp/booking-edit'
import type { Booking } from '../../src/types/booking'

function booking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: 'b',
    check_in: '2026-10-25T14:00:00',
    check_out: '2026-10-27T12:00:00',
    rental_mode: 'daily',
    adults_count: 2,
    children_count: 0,
    total_price: 30000,
    calculated_price: 30000,
    notes: null,
    ...overrides,
  } as Booking
}

test('an untouched form sends nothing', () => {
  const b = booking()
  expect(editPatch(b, formFromBooking(b))).toEqual({ patch: {} })
})

test('new dates go out as days, both ends together', () => {
  const b = booking()
  expect(editPatch(b, { ...formFromBooking(b), checkOut: '2026-10-28' })).toEqual({
    patch: { check_in: '2026-10-25', check_out: '2026-10-28' },
  })
})

test('an hourly stay keeps its day and sends its times', () => {
  const b = booking({ rental_mode: 'hourly', check_in: '2026-10-25T15:00:00', check_out: '2026-10-25T18:00:00' })
  const form = formFromBooking(b)
  expect(form).toMatchObject({ day: '2026-10-25', start: '15:00', end: '18:00' })
  expect(editPatch(b, { ...form, end: '19:00' })).toEqual({
    patch: { check_in: '2026-10-25T15:00:00', check_out: '2026-10-25T19:00:00' },
  })
})

test('a check-out not after the check-in is refused', () => {
  const b = booking()
  expect(editPatch(b, { ...formFromBooking(b), checkOut: '2026-10-25' })).toEqual({ error: 'dates' })
})

test('a stay needs at least one adult', () => {
  const b = booking()
  expect(editPatch(b, { ...formFromBooking(b), adults: '0' })).toEqual({ error: 'adults' })
  expect(editPatch(b, { ...formFromBooking(b), children: '-1' })).toEqual({ error: 'adults' })
})

test('a price typed with spaces is read as a number, a negative one is refused', () => {
  const b = booking()
  expect(editPatch(b, { ...formFromBooking(b), price: '35 000' })).toEqual({ patch: { total_price: 35000 } })
  expect(editPatch(b, { ...formFromBooking(b), price: '-5' })).toEqual({ error: 'price' })
  expect(editPatch(b, { ...formFromBooking(b), price: '' })).toEqual({ error: 'price' })
})

test('guests and notes go out only when changed', () => {
  const b = booking({ notes: 'поздний заезд' })
  expect(editPatch(b, { ...formFromBooking(b), children: '1', notes: 'поздний заезд ' })).toEqual({
    patch: { children_count: 1 },
  })
})

test('a door code is sent trimmed and only when changed; an empty one clears it, and it never moves the price', () => {
  const b = booking({ door_code: '4512#' })
  expect(formFromBooking(b).doorCode).toBe('4512#')
  expect(editPatch(b, { ...formFromBooking(b), doorCode: '4512# ' })).toEqual({ patch: {} })
  expect(editPatch(b, { ...formFromBooking(b), doorCode: ' 7788 ' })).toEqual({ patch: { door_code: '7788' } })
  expect(editPatch(b, { ...formFromBooking(b), doorCode: '' })).toEqual({ patch: { door_code: '' } })
  // A caller who may not see it reads null: an untouched field sends nothing.
  const hidden = booking({ door_code: null })
  expect(editPatch(hidden, formFromBooking(hidden))).toEqual({ patch: {} })
})

test('an hourly stay past midnight is edited, its end on the next day', () => {
  const b = booking({ rental_mode: 'hourly', check_in: '2026-10-25T22:00:00', check_out: '2026-10-26T02:00:00' })
  const form = formFromBooking(b)
  expect(form).toMatchObject({ day: '2026-10-25', start: '22:00', end: '02:00' })
  // Untouched, it sends nothing; a note alone saves.
  expect(editPatch(b, form)).toEqual({ patch: {} })
  expect(editPatch(b, { ...form, notes: 'ключи у охраны' })).toEqual({ patch: { notes: 'ключи у охраны' } })
  expect(editPatch(b, { ...form, end: '03:00' })).toEqual({
    patch: { check_in: '2026-10-25T22:00:00', check_out: '2026-10-26T03:00:00' },
  })
  // The same start and end is no stay.
  expect(editPatch(b, { ...form, end: '22:00' })).toEqual({ error: 'dates' })
})

test('the stay the new dates run into: nights by the day, hours by the minute; this booking and cancelled ones never', () => {
  const other = (id: string, check_in: string, check_out: string, status: Booking['status'] = 'confirmed') => ({ id, check_in, check_out, status })
  const flat = [
    other('b', '2026-10-20T14:00:00', '2026-10-30T12:00:00'),
    other('before', '2026-10-23T14:00:00', '2026-10-25T12:00:00'),
    other('after', '2026-10-28T14:00:00', '2026-10-29T12:00:00'),
    other('gone', '2026-10-26T14:00:00', '2026-10-27T12:00:00', 'cancelled'),
  ]
  // Out on the 25th at noon, in on the 28th: the days touch, nothing overlaps.
  expect(editClash('b', '2026-10-25', '2026-10-28', false, flat)).toBeNull()
  expect(editClash('b', '2026-10-24', '2026-10-28', false, flat)?.id).toBe('before')
  expect(editClash('b', '2026-10-26', '2026-10-29', false, flat)?.id).toBe('after')
  const hours = [other('h', '2026-10-25T15:00:00', '2026-10-25T18:00:00')]
  expect(editClash('b', '2026-10-25T18:00:00', '2026-10-25T20:00:00', true, hours)).toBeNull()
  expect(editClash('b', '2026-10-25T17:00:00', '2026-10-25T20:00:00', true, hours)?.id).toBe('h')
})
