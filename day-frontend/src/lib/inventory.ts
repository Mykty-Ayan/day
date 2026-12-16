/** The rules of the stock screen, kept apart from the page so they can be tested. */

import { isAxiosError } from 'axios'
import type { MovementInput, Product, ProductInput, ServiceInput } from '../api/inventory'
import { expenseAmount, plainAmount } from './expenses'

/** The ceiling of a money column on the server, as for payments. */
const MAX_MONEY = 9_999_999_999.99
const MAX_QUANTITY = 100_000

export interface ProductForm {
  name: string
  category: string
  price: string
  sort_order: string
  /** '' for no threshold. */
  par_level: string
  is_active: boolean
}

export const emptyProductForm = (): ProductForm => ({
  name: '',
  category: '',
  price: '',
  sort_order: '0',
  par_level: '',
  is_active: true,
})

export function productFormOf(p: Product): ProductForm {
  return {
    name: p.name,
    category: p.category,
    price: String(p.price),
    sort_order: String(p.sort_order),
    par_level: p.par_level === null ? '' : String(p.par_level),
    is_active: p.is_active,
  }
}

/** Money as typed ("1 500", "350,50"), kept to the tiyn as the server does. */
function moneyOk(value: string, allowZero: boolean): boolean {
  if (!/^\d+(\.\d{1,2})?$/.test(plainAmount(value))) return false
  const amount = expenseAmount(value)
  return (allowZero ? amount >= 0 : amount > 0) && amount <= MAX_MONEY
}

/** The translation key of what is wrong, or null when the form can be sent. */
export function productFormError(form: ProductForm): string | null {
  if (!form.name.trim()) return 'inventory.errors.name'
  if (!moneyOk(form.price, true)) return 'inventory.errors.price'
  if (!/^\d{1,5}$/.test(form.sort_order.trim()) || Number(form.sort_order) > 10_000) return 'inventory.errors.order'
  const par = form.par_level.trim()
  if (par && (!/^\d{1,6}$/.test(par) || Number(par) > MAX_QUANTITY)) return 'inventory.errors.par'
  return null
}

export function productInput(form: ProductForm): ProductInput {
  return {
    name: form.name.trim(),
    category: form.category.trim(),
    description: null,
    price: expenseAmount(form.price),
    is_active: form.is_active,
    sort_order: Number(form.sort_order),
    par_level: form.par_level.trim() ? Number(form.par_level) : null,
  }
}

export interface ServiceForm {
  name: string
  description: string
  price: string
  per_night: boolean
  /** '' for no limit. */
  daily_limit: string
  /** '' or '0' for any time. */
  lead_hours: string
  sort_order: string
  is_active: boolean
}

export const emptyServiceForm = (): ServiceForm => ({
  name: '',
  description: '',
  price: '',
  per_night: false,
  daily_limit: '',
  lead_hours: '',
  sort_order: '0',
  is_active: true,
})

export function serviceFormOf(p: Product): ServiceForm {
  return {
    name: p.name,
    description: p.description ?? '',
    price: String(p.price),
    per_night: p.per_night,
    daily_limit: p.daily_limit === null ? '' : String(p.daily_limit),
    lead_hours: p.lead_hours ? String(p.lead_hours) : '',
    sort_order: String(p.sort_order),
    is_active: p.is_active,
  }
}

/** A whole number within the bounds, or empty. */
const wholeOrEmpty = (value: string, min: number, max: number) =>
  !value.trim() || (/^\d{1,4}$/.test(value.trim()) && Number(value) >= min && Number(value) <= max)

export function serviceFormError(form: ServiceForm): string | null {
  if (!form.name.trim()) return 'inventory.services.errors.name'
  if (!moneyOk(form.price, true)) return 'inventory.errors.price'
  if (!wholeOrEmpty(form.daily_limit, 1, 1000)) return 'inventory.services.errors.dailyLimit'
  if (!wholeOrEmpty(form.lead_hours, 0, 720)) return 'inventory.services.errors.leadHours'
  if (!/^\d{1,5}$/.test(form.sort_order.trim()) || Number(form.sort_order) > 10_000) return 'inventory.errors.order'
  return null
}

/** What the server is sent; the kind only for a new one, as it is set once. */
export function serviceInput(form: ServiceForm, isNew: boolean): ServiceInput {
  return {
    ...(isNew ? { kind: 'service' as const } : {}),
    name: form.name.trim(),
    description: form.description.trim() || null,
    price: expenseAmount(form.price),
    is_active: form.is_active,
    sort_order: Number(form.sort_order),
    per_night: form.per_night,
    daily_limit: form.daily_limit.trim() ? Number(form.daily_limit) : null,
    lead_hours: form.lead_hours.trim() ? Number(form.lead_hours) : 0,
  }
}

export interface MovementForm {
  kind: MovementInput['kind']
  /** How many; for a count, the difference with a sign ("-2"). */
  quantity: string
  unit_cost: string
  spent_on: string
  note: string
}

export const emptyMovementForm = (today: string): MovementForm => ({
  kind: 'purchase',
  quantity: '',
  unit_cost: '',
  spent_on: today,
  note: '',
})

export function movementFormError(form: MovementForm): string | null {
  const signed = form.kind === 'adjust'
  const text = form.quantity.trim()
  if (!(signed ? /^[-+]?\d+$/ : /^\d+$/).test(text) || Number(text) === 0 || Math.abs(Number(text)) > MAX_QUANTITY) {
    return 'inventory.errors.quantity'
  }
  if (form.kind === 'purchase') {
    if (!moneyOk(form.unit_cost, true)) return 'inventory.errors.unitCost'
    if (expenseAmount(form.unit_cost) * Number(text) > MAX_MONEY) return 'inventory.errors.total'
    if (!form.spent_on) return 'inventory.errors.day'
  } else if (!form.note.trim()) {
    return 'inventory.errors.reason'
  }
  return null
}

export function movementInput(form: MovementForm): MovementInput {
  const purchase = form.kind === 'purchase'
  return {
    kind: form.kind,
    quantity: Number(form.quantity.trim()),
    unit_cost: purchase ? expenseAmount(form.unit_cost) : null,
    spent_on: purchase ? form.spent_on : null,
    note: form.note.trim() || null,
  }
}

/** The stock on screen: red below the threshold, or at nothing when there is none. */
export const stockIsLow = (p: Pick<Product, 'stock' | 'par_level'>) =>
  p.par_level !== null ? p.stock < p.par_level : p.stock <= 0

/** The server's reason for refusing, when it gave one. */
export function serverReason(error: unknown): string | null {
  if (!isAxiosError(error)) return null
  const detail = (error.response?.data as { detail?: unknown } | undefined)?.detail
  return typeof detail === 'string' ? detail : null
}
