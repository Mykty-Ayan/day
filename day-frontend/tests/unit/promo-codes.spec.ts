/**
 * The promo codes screen's rules: what a code needs before it goes to the server (the same rules as
 * PromoCode.check() in the backend), what is sent, the line of conditions and an expired code.
 */

import { expect, test } from '@playwright/test'
import {
  conditionsLine,
  discountLabel,
  emptyPromoForm,
  isExpired,
  isUsedUp,
  normaliseCode,
  promoBody,
  promoFormErrors,
  promoFormOf,
  usesLine,
  type PromoCode,
} from '../../src/lib/promo-codes'

const form = (over: Partial<ReturnType<typeof emptyPromoForm>> = {}) => ({
  ...emptyPromoForm(),
  code: 'LETO',
  value: '10',
  ...over,
})

const promo = (over: Partial<PromoCode> = {}): PromoCode => ({
  id: 'p1',
  code: 'LETO',
  discount_percent: '10.00',
  discount_fixed: null,
  book_until: null,
  stay_from: null,
  stay_until: null,
  min_nights: 1,
  max_uses: null,
  once_per_guest: false,
  calendar_nights: false,
  is_active: true,
  created_at: null,
  uses: 0,
  ...over,
})

test('a code is kept as the server keeps it: no edge spaces, upper case', () => {
  expect(normaliseCode('  leto-2026 ')).toBe('LETO-2026')
  expect(normaliseCode('жаз')).toBe('ЖАЗ')
})

test('a fresh form is a percent code of one night with no dates and no limit', () => {
  expect(emptyPromoForm()).toEqual({
    code: '',
    kind: 'percent',
    value: '',
    book_until: '',
    stay_from: '',
    stay_until: '',
    min_nights: '1',
    max_uses: '',
    once_per_guest: false,
    calendar_nights: false,
  })
})

test('a good form has nothing wrong', () => {
  expect(promoFormErrors(form(), true)).toEqual({})
})

test('a code is 3 to 32 letters, digits, dashes or underscores, not at an end', () => {
  const wrong = (code: string) => promoFormErrors(form({ code }), true).code
  expect(wrong('')).toBe('promoCodes.errors.code')
  expect(wrong('AB')).toBe('promoCodes.errors.code')
  expect(wrong('A'.repeat(33))).toBe('promoCodes.errors.code')
  expect(wrong('MY CODE')).toBe('promoCodes.errors.code')
  expect(wrong('-LETO')).toBe('promoCodes.errors.code')
  expect(wrong('LETO_')).toBe('promoCodes.errors.code')
  expect(wrong('LE$TO')).toBe('promoCodes.errors.code')
  expect(wrong('A'.repeat(32))).toBeUndefined()
  expect(wrong('  leto-26  ')).toBeUndefined()
  expect(wrong('ЖАЗ_2026')).toBeUndefined()
})

test('a code that is not edited is not checked', () => {
  expect(promoFormErrors(form({ code: '' }), false)).toEqual({})
})

test('a percent is more than 0 and at most 50, to two decimals', () => {
  const wrong = (value: string) => promoFormErrors(form({ value }), true).value
  expect(wrong('')).toBe('promoCodes.errors.percent')
  expect(wrong('0')).toBe('promoCodes.errors.percent')
  expect(wrong('-5')).toBe('promoCodes.errors.percent')
  expect(wrong('50.01')).toBe('promoCodes.errors.percent')
  expect(wrong('abc')).toBe('promoCodes.errors.percent')
  expect(wrong('12.345')).toBe('promoCodes.errors.percent')
  expect(wrong('50')).toBeUndefined()
  expect(wrong('12,5')).toBeUndefined()
  expect(wrong('0.01')).toBeUndefined()
})

test('a sum is more than 0 and within the money bounds', () => {
  const wrong = (value: string) => promoFormErrors(form({ kind: 'fixed', value }), true).value
  expect(wrong('')).toBe('promoCodes.errors.sum')
  expect(wrong('0')).toBe('promoCodes.errors.sum')
  expect(wrong('1.234')).toBe('promoCodes.errors.sum')
  expect(wrong('10 000 000 000')).toBe('promoCodes.errors.sum')
  expect(wrong('5 000')).toBeUndefined()
  expect(wrong('5000,50')).toBeUndefined()
})

test('the nights covered end no earlier than they start', () => {
  expect(promoFormErrors(form({ stay_from: '2027-07-10', stay_until: '2027-07-01' }), true).stay_until).toBe(
    'promoCodes.errors.period',
  )
  expect(promoFormErrors(form({ stay_from: '2027-07-01', stay_until: '2027-07-01' }), true)).toEqual({})
  expect(promoFormErrors(form({ stay_from: '2027-07-10' }), true)).toEqual({})
  expect(promoFormErrors(form({ stay_until: '2027-07-01' }), true)).toEqual({})
})

test('minimum nights is a whole number from 1 to 365', () => {
  const wrong = (min_nights: string) => promoFormErrors(form({ min_nights }), true).min_nights
  expect(wrong('')).toBe('promoCodes.errors.minNights')
  expect(wrong('0')).toBe('promoCodes.errors.minNights')
  expect(wrong('366')).toBe('promoCodes.errors.minNights')
  expect(wrong('2.5')).toBe('promoCodes.errors.minNights')
  expect(wrong('1')).toBeUndefined()
  expect(wrong('365')).toBeUndefined()
})

test('a limit is empty or a whole number from 1', () => {
  const wrong = (max_uses: string) => promoFormErrors(form({ max_uses }), true).max_uses
  expect(wrong('')).toBeUndefined()
  expect(wrong('20')).toBeUndefined()
  expect(wrong('0')).toBe('promoCodes.errors.maxUses')
  expect(wrong('-1')).toBe('promoCodes.errors.maxUses')
  expect(wrong('1.5')).toBe('promoCodes.errors.maxUses')
  expect(wrong('2147483648')).toBe('promoCodes.errors.maxUses')
})

test('every wrong field is named at once', () => {
  const errors = promoFormErrors(form({ code: 'A', value: '', min_nights: '0' }), true)
  expect(Object.keys(errors).sort()).toEqual(['code', 'min_nights', 'value'])
})

test('a percent code is sent with the sum cleared, and a new code with its name', () => {
  expect(promoBody(form({ code: ' leto ', value: '12,5' }), true)).toEqual({
    code: 'LETO',
    discount_percent: '12.5',
    discount_fixed: null,
    book_until: null,
    stay_from: null,
    stay_until: null,
    min_nights: 1,
    max_uses: null,
    once_per_guest: false,
    calendar_nights: false,
  })
})

test('a sum code is sent with the percent cleared, dates and a limit as set', () => {
  const body = promoBody(
    form({
      kind: 'fixed',
      value: '5 000',
      book_until: '2027-06-30',
      stay_from: '2027-07-01',
      stay_until: '2027-08-31',
      min_nights: '3',
      max_uses: '20',
      once_per_guest: true,
      calendar_nights: true,
    }),
    true,
  )
  expect(body).toEqual({
    code: 'LETO',
    discount_percent: null,
    discount_fixed: '5000',
    book_until: '2027-06-30',
    stay_from: '2027-07-01',
    stay_until: '2027-08-31',
    min_nights: 3,
    max_uses: 20,
    once_per_guest: true,
    calendar_nights: true,
  })
})

test('a change never sends the name, and a date or limit emptied is sent as null', () => {
  const body = promoBody(form({ book_until: '', max_uses: '' }), false)
  expect(body).not.toHaveProperty('code')
  expect(body).toMatchObject({ book_until: null, max_uses: null, discount_percent: '10' })
})

test('a code opens in the form as the server keeps it', () => {
  expect(
    promoFormOf(
      promo({ discount_percent: null, discount_fixed: '5000.00', stay_from: '2027-07-01', min_nights: 3, max_uses: 20, once_per_guest: true, calendar_nights: true }),
    ),
  ).toEqual({
    code: 'LETO',
    kind: 'fixed',
    value: '5000',
    book_until: '',
    stay_from: '2027-07-01',
    stay_until: '',
    min_nights: '3',
    max_uses: '20',
    once_per_guest: true,
    calendar_nights: true,
  })
  expect(promoFormOf(promo({ discount_percent: '12.50' })).value).toBe('12.5')
  expect(promoFormOf(promo()).value).toBe('10')
})

test('the discount reads as a percent or as a sum taken off', () => {
  const money = (v: number | string) => `${v} ₸`
  expect(discountLabel(promo(), money, 'ru')).toBe('−10 %')
  expect(discountLabel(promo({ discount_percent: '12.50' }), money, 'en')).toBe('−12.5 %')
  expect(discountLabel(promo({ discount_percent: '12.50' }), money, 'ru')).toBe('−12,5 %')
  expect(discountLabel(promo({ discount_percent: null, discount_fixed: '5000.00' }), money, 'ru')).toBe('−5000.00 ₸')
})

test('the line of conditions holds only what is set', () => {
  const say = (key: string, values: Record<string, string | number> = {}) =>
    `${key}${Object.keys(values).length ? JSON.stringify(values) : ''}`
  const day = (iso: string) => `d:${iso}`
  expect(conditionsLine(promo(), say, day)).toBe('')
  expect(conditionsLine(promo({ book_until: '2027-06-30' }), say, day)).toBe('promoCodes.cond.bookUntil{"date":"d:2027-06-30"}')
  expect(conditionsLine(promo({ stay_from: '2027-07-01', stay_until: '2027-08-31' }), say, day)).toBe(
    'promoCodes.cond.stayBetween{"from":"d:2027-07-01","to":"d:2027-08-31"}',
  )
  expect(conditionsLine(promo({ stay_from: '2027-07-01' }), say, day)).toBe('promoCodes.cond.stayFrom{"date":"d:2027-07-01"}')
  expect(conditionsLine(promo({ stay_until: '2027-08-31' }), say, day)).toBe('promoCodes.cond.stayUntil{"date":"d:2027-08-31"}')
  expect(conditionsLine(promo({ min_nights: 1 }), say, day)).toBe('')
  expect(conditionsLine(promo({ min_nights: 3 }), say, day)).toBe('promoCodes.cond.minNights{"count":3}')
  // The limit is said once, with what is used of it (usesLine).
  expect(conditionsLine(promo({ max_uses: 20 }), say, day)).toBe('')
  expect(conditionsLine(promo({ once_per_guest: true }), say, day)).toBe('promoCodes.cond.oncePerGuest')
  expect(conditionsLine(promo({ calendar_nights: true }), say, day)).toBe('promoCodes.cond.calendarNights')
})

test('the conditions come in a fixed order, joined with a dot', () => {
  const say = (key: string) => key.split('.').pop()!
  const all = promo({
    book_until: '2027-06-30',
    stay_from: '2027-07-01',
    stay_until: '2027-08-31',
    min_nights: 3,
    max_uses: 20,
    once_per_guest: true,
    calendar_nights: true,
  })
  expect(conditionsLine(all, say, (iso) => iso)).toBe('bookUntil · stayBetween · calendarNights · minNights · oncePerGuest')
})

test('a code is expired the day after its last day to book, by the given day', () => {
  expect(isExpired(promo({ book_until: '2027-06-30' }), '2027-06-30')).toBe(false)
  expect(isExpired(promo({ book_until: '2027-06-30' }), '2027-07-01')).toBe(true)
  expect(isExpired(promo({ book_until: null }), '2027-07-01')).toBe(false)
})

test('a code is not called expired while the company day is unknown, or when it is off', () => {
  expect(isExpired(promo({ book_until: '2020-01-01' }), null)).toBe(false)
  expect(isExpired(promo({ book_until: '2020-01-01', is_active: false }), '2027-07-01')).toBe(false)
})

test('a row tells the bookings a code brought, against its limit when it has one', () => {
  const say = (key: string, values: Record<string, string | number> = {}) => `${key}${JSON.stringify(values)}`
  expect(usesLine(promo({ uses: 0 }), say)).toBe('')
  expect(usesLine(promo({ uses: 3 }), say)).toBe('promoCodes.uses{"count":3}')
  expect(usesLine(promo({ uses: 0, max_uses: 20 }), say)).toBe('promoCodes.usesOf{"uses":0,"count":20}')
  expect(usesLine(promo({ uses: 3, max_uses: 20 }), say)).toBe('promoCodes.usesOf{"uses":3,"count":20}')
})

test('a code is used up once its limit of bookings is made, and only while it is on', () => {
  expect(isUsedUp(promo({ uses: 19, max_uses: 20 }))).toBe(false)
  expect(isUsedUp(promo({ uses: 20, max_uses: 20 }))).toBe(true)
  expect(isUsedUp(promo({ uses: 50, max_uses: null }))).toBe(false)
  expect(isUsedUp(promo({ uses: 20, max_uses: 20, is_active: false }))).toBe(false)
})
