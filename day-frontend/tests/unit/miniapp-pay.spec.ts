/**
 * The Mini App's payment screen as the mockup draws it: which sums it offers,
 * what the main button records, and the deposit beside a payment or alone.
 */

import { expect, test } from '@playwright/test'
import { amountOptions, firstChoice, mainLabel, payCandidates, payPlan, typedAmount } from '../../src/pages/miniapp/pay'
import { searchStays } from '../../src/pages/miniapp/stay-search'

const ids = (options: ReturnType<typeof amountOptions>) => options.map((option) => option.id)

test('a stay half paid: the rest, the first night, the deposit and any sum; no half once money came in', () => {
  const options = amountOptions({ debt: 34000, paid: 20000, total: 54000, firstNight: 27000, depositMissing: true })
  // The mockup's Aigerim: 20 000 paid, so the first night (27 000) is still unpaid.
  expect(options).toEqual([
    { id: 'rest', value: 34000 },
    { id: 'first', value: 27000 },
    { id: 'deposit', value: 0 },
    { id: 'custom', value: 0 },
  ])
})

test('nothing paid yet: half the price too; the first night only while it is less than the debt', () => {
  expect(ids(amountOptions({ debt: 40000, paid: 0, total: 40000, firstNight: 20000, depositMissing: false }))).toEqual([
    'rest',
    'first',
    'half',
    'custom',
  ])
  // One night left, or hours: there is no first night to offer.
  expect(ids(amountOptions({ debt: 15000, paid: 0, total: 15000, firstNight: null, depositMissing: false }))).toEqual([
    'rest',
    'half',
    'custom',
  ])
  // The first night already covered by what was paid.
  expect(ids(amountOptions({ debt: 30000, paid: 27000, total: 57000, firstNight: 27000, depositMissing: false }))).toEqual([
    'rest',
    'custom',
  ])
})

test('nothing owed for the stay: the deposit alone, and the screen opens on it', () => {
  expect(ids(amountOptions({ debt: 0, paid: 20000, total: 20000, firstNight: null, depositMissing: true }))).toEqual(['deposit'])
  expect(firstChoice(0)).toBe('deposit')
  expect(firstChoice(5000)).toBe('rest')
})

test('a typed sum: spaces and a comma are read, anything else is no sum', () => {
  expect(typedAmount('15 000')).toBe(15000)
  expect(typedAmount('327,50')).toBe(327.5)
  expect(typedAmount('')).toBe(0)
  expect(typedAmount('abc')).toBe(0)
  expect(typedAmount('-5')).toBe(0)
})

test('the deposit goes beside a payment only when ticked, and alone when chosen', () => {
  const options = amountOptions({ debt: 34000, paid: 20000, total: 54000, firstNight: 27000, depositMissing: true })
  const base = { options, typed: '', debt: 34000, depositMissing: true, depositAmount: 10000 }

  const rest = payPlan({ ...base, choice: 'rest', withDeposit: false })
  expect(rest).toEqual({ choice: 'rest', amount: 34000, deposit: 0, depositBox: true })
  expect(mainLabel(rest)).toBe('amount')

  const both = payPlan({ ...base, choice: 'rest', withDeposit: true })
  expect(both).toEqual({ choice: 'rest', amount: 34000, deposit: 10000, depositBox: true })
  expect(mainLabel(both)).toBe('both')

  // The box is not asked: the deposit is the choice itself.
  const alone = payPlan({ ...base, choice: 'deposit', withDeposit: false })
  expect(alone).toEqual({ choice: 'deposit', amount: 0, deposit: 10000, depositBox: false })
  expect(mainLabel(alone)).toBe('deposit')
})

test('"Another sum" records what is typed, and nothing until a sum is typed', () => {
  const options = amountOptions({ debt: 30000, paid: 0, total: 30000, firstNight: null, depositMissing: false })
  const base = { options, choice: 'custom' as const, debt: 30000, depositMissing: false, depositAmount: 0, withDeposit: false }
  expect(mainLabel(payPlan({ ...base, typed: '' }))).toBe('none')
  expect(payPlan({ ...base, typed: '15 000' }).amount).toBe(15000)
})

test('a choice no longer offered falls back to the first one; a flat with no deposit set asks for none', () => {
  // The debt was paid elsewhere meanwhile: "rest" is gone, the deposit is left.
  const options = amountOptions({ debt: 0, paid: 20000, total: 20000, firstNight: null, depositMissing: true })
  expect(payPlan({ options, choice: 'rest', typed: '', debt: 0, depositMissing: true, depositAmount: 5000, withDeposit: false })).toEqual({
    choice: 'deposit',
    amount: 0,
    deposit: 5000,
    depositBox: false,
  })
  const none = amountOptions({ debt: 10000, paid: 0, total: 10000, firstNight: null, depositMissing: true })
  const plan = payPlan({ options: none, choice: 'rest', typed: '', debt: 10000, depositMissing: true, depositAmount: 0, withDeposit: true })
  expect(plan.deposit).toBe(0)
  expect(plan.depositBox).toBe(false)
})

test('"Who is paying": a stay debt or a missing deposit, nearest first, found by name or phone', () => {
  const stay = (guest_name: string, check_in: string, more: object) => ({
    status: 'confirmed' as const,
    total_price: 20000,
    paid_amount: 20000,
    deposit_owed: 0,
    guest_phone: '+7 701 555 12 34',
    guest_name,
    check_in,
    ...more,
  })
  const all = [
    stay('Ерлан Б.', '2026-12-02', { paid_amount: 5000 }),
    stay('Айгерим К.', '2026-12-04', { deposit_owed: 10000 }),
    stay('Даурен', '2026-12-01', {}),
    stay('Минибар', '2026-12-01', { orders_due: 3000 }),
    stay('Отменил', '2026-12-01', { status: 'cancelled', paid_amount: 0 }),
    stay('Гаухар Н.', '2026-12-05', { paid_amount: 10000, deposit_owed: 10000, guest_phone: '+7 702 111 22 33' }),
  ]
  const found = (query: string) => searchStays(payCandidates(all), query).map((item) => item.guest_name)
  expect(found('')).toEqual(['Ерлан Б.', 'Айгерим К.', 'Гаухар Н.'])
  expect(found('айг')).toEqual(['Айгерим К.'])
  expect(found('111 22')).toEqual(['Гаухар Н.'])
  expect(found('нет такого')).toEqual([])
})
