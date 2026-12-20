/**
 * A promo code on a booking made by hand: what the price says of a code typed, a refusal from the
 * server, and the line a booking shows by its sum (with the discount, none for these nights, or the
 * host's own price).
 */

import { AxiosError, AxiosHeaders } from 'axios'
import { expect, test } from '@playwright/test'
import {
  promoBill,
  promoBillWords,
  promoCodeAsked,
  promoQuote,
  promoRefused,
  promoRefusedText,
  promoTakenLabel,
  standingRefusal,
} from '../../src/lib/promo-booking'
import type { PriceCalculation } from '../../src/types/booking'

const say = (key: string, values: Record<string, unknown> = {}) =>
  Object.keys(values).length ? `${key}${JSON.stringify(values)}` : key
const money = (value: number) => `${value} ₸`

const price = (over: Partial<PriceCalculation> = {}): PriceCalculation => ({
  nights: 3,
  hours: 0,
  unit_label: 'nights',
  base_total: 60000,
  weekend_surcharge: 0,
  seasonal_adjustment: 0,
  extra_guest_surcharge: 0,
  discount_amount: 0,
  total: 60000,
  promo_discount: 0,
  promo_refusal: null,
  promo_min_nights: null,
  ...over,
})

const refusal = (status: number, detail: unknown) =>
  new AxiosError('refused', String(status), undefined, undefined, {
    status,
    statusText: '',
    data: { detail },
    headers: {},
    config: { headers: new AxiosHeaders() },
  })

test('a code the price took reads as the sum it took', () => {
  expect(promoQuote(price({ promo_discount: 6000, discount_amount: 6000, total: 54000 }))).toEqual({ kind: 'taken', amount: 6000 })
})

test('a refused code says why, with the nights it needs', () => {
  expect(promoQuote(price({ promo_refusal: 'min_nights', promo_min_nights: 4 }))).toEqual({
    kind: 'refused',
    refused: { reason: 'min_nights', minNights: 4 },
  })
  expect(promoQuote(price({ promo_refusal: 'unknown' }))).toEqual({ kind: 'refused', refused: { reason: 'unknown', minNights: null } })
})

test('a code beaten by the long-stay discount is no refusal', () => {
  expect(promoQuote(price({ promo_refusal: 'long_stay' }))).toEqual({ kind: 'longStay' })
})

test('no answer yet, or a price asked without a code, says nothing of a code', () => {
  expect(promoQuote(undefined)).toBeNull()
  expect(promoQuote(price())).toBeNull()
})

test('a refusal is put in words, by its count for the nights', () => {
  expect(promoRefusedText({ reason: 'min_nights', minNights: 4 }, say)).toBe('bookings.promo.refused.min_nights{"count":4}')
  expect(promoRefusedText({ reason: 'expired', minNights: null }, say)).toBe('bookings.promo.refused.expired{"count":0}')
})

test('a 422 for the code is told from other refusals', () => {
  expect(promoRefused(refusal(422, { code: 'promo_refused', reason: 'min_nights', min_nights: 3, message: 'x' }))).toEqual({
    reason: 'min_nights',
    minNights: 3,
  })
  expect(promoRefused(refusal(422, { code: 'promo_refused', reason: 'used_up', message: 'x' }))).toEqual({
    reason: 'used_up',
    minNights: null,
  })
  expect(promoRefused(refusal(422, { code: 'stay_rules', breaches: [] }))).toBeNull()
  expect(promoRefused(refusal(422, 'Date range overlaps with existing booking'))).toBeNull()
  expect(promoRefused(new Error('offline'))).toBeNull()
})

const booking = { promo_code: 'LETO', promo_discount: 6000, total_price: 54000, calculated_price: 54000 }

test('a booking with a code that took money shows the code and the sum', () => {
  const bill = promoBill(booking)!
  expect(bill).toEqual({ kind: 'discount', code: 'LETO', amount: 6000 })
  expect(promoBillWords(bill, say, money)).toEqual({
    label: 'bookings.promo.line{"code":"LETO"}',
    value: '−6000 ₸',
    sentence: 'bookings.promo.line{"code":"LETO"} −6000 ₸',
  })
})

test('a code kept that takes nothing for these nights says so', () => {
  const bill = promoBill({ ...booking, promo_discount: 0, total_price: 60000, calculated_price: 60000 })!
  expect(bill).toEqual({ kind: 'none', code: 'LETO' })
  expect(promoBillWords(bill, say, money).sentence).toBe('bookings.promo.line{"code":"LETO"}, bookings.promo.noNights')
})

test('a price typed by hand shows only the code: the sum is the host’s own', () => {
  const bill = promoBill({ ...booking, total_price: 50000 })!
  expect(bill).toEqual({ kind: 'own', code: 'LETO' })
  expect(promoBillWords(bill, say, money)).toEqual({
    label: 'bookings.promo.line{"code":"LETO"}',
    value: '',
    sentence: 'bookings.promo.line{"code":"LETO"}',
  })
})

test('a booking without a code, or the grid’s copy of one, shows no line', () => {
  expect(promoBill({ ...booking, promo_code: null })).toBeNull()
  expect(promoBill({ total_price: 54000 } as never)).toBeNull()
})

const invited = { ...booking, promo_code: 'T8N4RW6', promo_kind: 'friend' as const }

test('a friend’s code reads as an invitation, never by the code', () => {
  const bill = promoBill(invited)!
  expect(bill).toEqual({ kind: 'discount', code: 'T8N4RW6', amount: 6000, friend: true })
  expect(promoBillWords(bill, say, money)).toEqual({
    label: 'bookings.promo.friendLine',
    value: '−6000 ₸',
    sentence: 'bookings.promo.friendLine −6000 ₸',
  })
})

test('an invitation keeps its words with a price typed by hand and with nothing for these nights', () => {
  expect(promoBillWords(promoBill({ ...invited, total_price: 50000 })!, say, money).sentence).toBe('bookings.promo.friendLine')
  const none = promoBill({ ...invited, promo_discount: 0, total_price: 60000, calculated_price: 60000 })!
  expect(promoBillWords(none, say, money).sentence).toBe('bookings.promo.friendLine, bookings.promo.noNights')
})

test('a host’s code is told as before, its kind said or not', () => {
  expect(promoBill({ ...booking, promo_kind: 'promo' })).toEqual({ kind: 'discount', code: 'LETO', amount: 6000 })
})

test('a friend’s code the price took is told as an invitation in the booking forms', () => {
  const taken = promoQuote(price({ promo_discount: 6000, discount_amount: 6000, total: 54000, promo_kind: 'friend' }))!
  expect(taken).toEqual({ kind: 'taken', amount: 6000, friend: true })
  expect(promoTakenLabel(taken as { friend?: true }, 'T8N4RW6', say)).toBe('bookings.promo.friendLine')
  expect(promoTakenLabel({}, 'LETO', say)).toBe('bookings.promo.line{"code":"LETO"}')
})

test('the guest’s discount for friends has no code: the bill says «за приглашённых друзей» and the sum', () => {
  const reward = { promo_code: null, promo_kind: 'reward' as const, promo_discount: 8800, total_price: 35200, calculated_price: 35200 }
  const bill = promoBill(reward)!
  expect(bill).toEqual({ kind: 'discount', code: '', amount: 8800, reward: true })
  expect(promoBillWords(bill, say, money)).toEqual({
    label: 'bookings.promo.rewardLine',
    value: '−8800 ₸',
    sentence: 'bookings.promo.rewardLine −8800 ₸',
  })
})

test('a booking with that discount keeps the words when the host typed the price by hand', () => {
  const bill = promoBill({ promo_code: null, promo_kind: 'reward', promo_discount: 8800, total_price: 30000, calculated_price: 35200 })!
  expect(bill).toEqual({ kind: 'own', code: '', reward: true })
  expect(promoBillWords(bill, say, money).sentence).toBe('bookings.promo.rewardLine')
})

test('no code and no kind is still no line', () => {
  expect(promoBill({ promo_code: null, promo_kind: null, promo_discount: 0, total_price: 1, calculated_price: 1 })).toBeNull()
})

test('a Day code the price took is kept as Day’s and named so in the booking forms', () => {
  const taken = promoQuote(price({ promo_discount: 6000, discount_amount: 6000, total: 54000, promo_kind: 'day' }))!
  expect(taken).toEqual({ kind: 'taken', amount: 6000, day: true })
  expect(promoTakenLabel(taken as { day?: true }, 'ZIMA', say)).toBe('bookings.promo.dayLine{"code":"ZIMA"}')
})

test('a booking made with a Day code says Day and shows the code and the sum', () => {
  const bill = promoBill({ ...booking, promo_code: 'ZIMA', promo_kind: 'day' })!
  expect(bill).toEqual({ kind: 'discount', code: 'ZIMA', amount: 6000, day: true })
  expect(promoBillWords(bill, say, money)).toEqual({
    label: 'bookings.promo.dayLine{"code":"ZIMA"}',
    value: '−6000 ₸',
    sentence: 'bookings.promo.dayLine{"code":"ZIMA"} −6000 ₸',
  })
  const none = promoBill({ ...booking, promo_code: 'ZIMA', promo_kind: 'day', promo_discount: 0, total_price: 60000, calculated_price: 60000 })!
  expect(promoBillWords(none, say, money).sentence).toBe('bookings.promo.dayLine{"code":"ZIMA"}, bookings.promo.noNights')
})

test('a code that can no longer be used says so without telling why', () => {
  expect(promoRefusedText({ reason: 'unavailable', minNights: null }, say)).toBe('bookings.promo.refused.unavailable{"count":0}')
  expect(promoRefused(refusal(422, { code: 'promo_refused', reason: 'unavailable', message: 'x' }))).toEqual({
    reason: 'unavailable',
    minNights: null,
  })
})

test('the price asks with the typed code, and with none while its refusal stands', () => {
  const refused = { reason: 'unavailable' as const, minNights: null }
  expect(promoCodeAsked('ZIMA', null)).toBe('ZIMA')
  expect(promoCodeAsked('ZIMA', refused)).toBe('')
})

test('a refusal stands for the very booking refused, and ends when anything in it changes', () => {
  const sent: { property_id: string; check_in: string; check_out: string; promo_code?: string } = {
    property_id: 'p',
    check_in: '2099-01-01',
    check_out: '2099-01-03',
    promo_code: 'ZIMA',
  }
  const refusal = { payload: sent, refused: { reason: 'unavailable' as const, minNights: null } }
  expect(standingRefusal(null, sent)).toBeNull()
  expect(standingRefusal(refusal, { ...sent })).toBe(refusal.refused)
  expect(standingRefusal(refusal, { ...sent, promo_code: 'VESNA' })).toBeNull()
  expect(standingRefusal(refusal, { ...sent, promo_code: undefined })).toBeNull()
  expect(standingRefusal(refusal, { ...sent, check_out: '2099-01-04' })).toBeNull()
})
