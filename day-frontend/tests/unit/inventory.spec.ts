/**
 * The stock screen's rules: what a product, a service and a movement need before they go
 * to the server, and what the server is sent.
 */

import { expect, test } from '@playwright/test'
import {
  emptyMovementForm,
  emptyProductForm,
  emptyServiceForm,
  movementFormError,
  movementInput,
  productFormError,
  productInput,
  serviceFormError,
  serviceFormOf,
  serviceInput,
  stockIsLow,
} from '../../src/lib/inventory'
import type { Product } from '../../src/api/inventory'

test('a product needs a name and a price within the money bounds', () => {
  const form = { ...emptyProductForm(), name: ' Кола 0,5 ', category: ' Напитки ', price: '1 500' }
  expect(productFormError(form)).toBeNull()
  expect(productInput(form)).toEqual({
    name: 'Кола 0,5',
    category: 'Напитки',
    description: null,
    price: 1500,
    is_active: true,
    sort_order: 0,
    par_level: null,
  })
  expect(productInput({ ...form, par_level: ' 6 ' }).par_level).toBe(6)
  for (const par_level of ['-1', '1.5', '100001', 'x']) {
    expect(productFormError({ ...form, par_level })).toBe('inventory.errors.par')
  }
  expect(productFormError({ ...form, price: '0' })).toBeNull()
  expect(productFormError({ ...form, name: '  ' })).toBe('inventory.errors.name')
  for (const price of ['', '-1', '1.001', '10000000000', 'abc']) {
    expect(productFormError({ ...form, price })).toBe('inventory.errors.price')
  }
  expect(productFormError({ ...form, sort_order: '-1' })).toBe('inventory.errors.order')
})

test('a purchase needs a quantity, a purchase price and a day', () => {
  const form = { ...emptyMovementForm('2026-10-25'), quantity: '24', unit_cost: '350' }
  expect(movementFormError(form)).toBeNull()
  expect(movementInput(form)).toEqual({ kind: 'purchase', quantity: 24, unit_cost: 350, spent_on: '2026-10-25', note: null })
  for (const quantity of ['', '0', '-2', '1.5', '100001']) {
    expect(movementFormError({ ...form, quantity })).toBe('inventory.errors.quantity')
  }
  expect(movementFormError({ ...form, unit_cost: '' })).toBe('inventory.errors.unitCost')
  expect(movementFormError({ ...form, unit_cost: '9999999999.99', quantity: '2' })).toBe('inventory.errors.total')
  expect(movementFormError({ ...form, spent_on: '' })).toBe('inventory.errors.day')
})

test('a write-off and a count need a reason; only a count may go below zero', () => {
  const writeoff = { ...emptyMovementForm('2026-10-25'), kind: 'writeoff' as const, quantity: '2', unit_cost: '350' }
  expect(movementFormError(writeoff)).toBe('inventory.errors.reason')
  expect(movementInput({ ...writeoff, note: 'Разбили' })).toEqual({
    kind: 'writeoff',
    quantity: 2,
    unit_cost: null,
    spent_on: null,
    note: 'Разбили',
  })
  expect(movementFormError({ ...writeoff, quantity: '-2', note: 'x' })).toBe('inventory.errors.quantity')

  const count = { ...writeoff, kind: 'adjust' as const, quantity: '-3', note: 'Пересчёт' }
  expect(movementFormError(count)).toBeNull()
  expect(movementInput(count).quantity).toBe(-3)
  expect(movementFormError({ ...count, quantity: '0' })).toBe('inventory.errors.quantity')
})

test('red below the threshold; without one, at nothing or less', () => {
  const none = (stock: number) => stockIsLow({ stock, par_level: null })
  expect([none(-1), none(0), none(1)]).toEqual([true, true, false])
  const par = (stock: number) => stockIsLow({ stock, par_level: 5 })
  expect([par(4), par(5), par(6)]).toEqual([true, false, false])
})

test('a new service is sent with its kind, its nights, its limit and its lead time', () => {
  const form = { ...emptyServiceForm(), name: ' Проектор ', description: ' С экраном ', price: '5 000', per_night: true, daily_limit: ' 1 ', lead_hours: '12' }
  expect(serviceFormError(form)).toBeNull()
  expect(serviceInput(form, true)).toEqual({
    kind: 'service',
    name: 'Проектор',
    description: 'С экраном',
    price: 5000,
    is_active: true,
    sort_order: 0,
    per_night: true,
    daily_limit: 1,
    lead_hours: 12,
  })
})

test('an edited service is sent without its kind; empty limit and lead time mean none', () => {
  const form = { ...emptyServiceForm(), name: 'Оформление к свиданию', price: '5000' }
  const sent = serviceInput(form, false)
  expect(sent).not.toHaveProperty('kind')
  expect(sent).toMatchObject({ description: null, per_night: false, daily_limit: null, lead_hours: 0 })
})

test("a service's limit is 1 to 1000 and its lead time 0 to 720 hours, whole or empty", () => {
  const form = { ...emptyServiceForm(), name: 'Проектор', price: '5000' }
  for (const daily_limit of ['', '1', '1000']) expect(serviceFormError({ ...form, daily_limit })).toBeNull()
  for (const daily_limit of ['0', '1001', '1.5', '-1', 'x']) {
    expect(serviceFormError({ ...form, daily_limit })).toBe('inventory.services.errors.dailyLimit')
  }
  for (const lead_hours of ['', '0', '720']) expect(serviceFormError({ ...form, lead_hours })).toBeNull()
  for (const lead_hours of ['721', '1.5', '-1', 'x']) {
    expect(serviceFormError({ ...form, lead_hours })).toBe('inventory.services.errors.leadHours')
  }
})

test('a service needs a name and a price within the money bounds', () => {
  const form = { ...emptyServiceForm(), name: 'Проектор', price: '5000' }
  expect(serviceFormError({ ...form, name: ' ' })).toBe('inventory.services.errors.name')
  for (const price of ['', '-1', '1.001']) expect(serviceFormError({ ...form, price })).toBe('inventory.errors.price')
})

test('a saved service fills the form; no lead time reads as empty', () => {
  const service = {
    id: 's', name: 'Проектор', category: '', description: null, photo_url: null, price: 5000, is_active: false, sort_order: 2,
    par_level: null, kind: 'service', per_night: true, daily_limit: null, lead_hours: 0, stock: 0, to_buy: 0, archived_at: null,
  } satisfies Product
  expect(serviceFormOf(service)).toEqual({
    name: 'Проектор', description: '', price: '5000', per_night: true, daily_limit: '', lead_hours: '', sort_order: '2', is_active: false,
  })
})
