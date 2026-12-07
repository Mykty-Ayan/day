/**
 * What the payment screen offers and what it records, as the mockup draws it:
 * the sums to choose from, the deposit beside them, and the main button's words.
 * Kept free of React so the rules can be tested on their own.
 */

import { halfOf } from '../../lib/booking-money'
import type { Booking } from '../../types/booking'

export type AmountChoice = 'rest' | 'first' | 'half' | 'deposit' | 'custom'

export type AmountOption = { id: AmountChoice; value: number }

/** The sums a guest may pay, in the mockup's order. The rest of the stay; its
 *  first night while it is less than what is owed and not paid yet; half the
 *  price while nothing came in; the deposit alone while it is missing; any sum. */
export function amountOptions({
  debt,
  paid,
  total,
  firstNight,
  depositMissing,
}: {
  debt: number
  paid: number
  total: number
  /** Null for hours or a single night: there is no first night to take. */
  firstNight: number | null
  depositMissing: boolean
}): AmountOption[] {
  const options: AmountOption[] = []
  const half = halfOf(total)
  if (debt > 0) options.push({ id: 'rest', value: debt })
  if (firstNight !== null && debt > firstNight && paid < firstNight) options.push({ id: 'first', value: firstNight })
  if (debt >= half && paid === 0) options.push({ id: 'half', value: half })
  if (depositMissing) options.push({ id: 'deposit', value: 0 })
  if (debt > 0) options.push({ id: 'custom', value: 0 })
  return options
}

/** What the screen opens on: the rest while something is owed, else the deposit. */
export function firstChoice(debt: number): AmountChoice {
  return debt > 0 ? 'rest' : 'deposit'
}

/** A typed sum: spaces dropped, a comma read as the decimal point. 0 when it is not a sum. */
export function typedAmount(text: string): number {
  const value = Number(text.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? value : 0
}

export type PayPlan = {
  /** The choice in force: the one tapped, or the first one offered. */
  choice: AmountChoice | null
  /** For the stay. */
  amount: number
  /** The deposit received with it, or alone. */
  deposit: number
  /** Whether "And the deposit received" is asked. */
  depositBox: boolean
}

/** What the main button records. The deposit goes alone when it is the choice or
 *  nothing is owed for the stay; beside a payment only when ticked. */
export function payPlan({
  options,
  choice,
  typed,
  debt,
  depositMissing,
  depositAmount,
  withDeposit,
}: {
  options: AmountOption[]
  choice: AmountChoice
  typed: string
  debt: number
  depositMissing: boolean
  depositAmount: number
  withDeposit: boolean
}): PayPlan {
  const active = options.find((option) => option.id === choice) ?? options[0]
  if (!active) return { choice: null, amount: 0, deposit: 0, depositBox: false }
  const amount = active.id === 'custom' ? typedAmount(typed) : active.value
  const depositOnly = active.id === 'deposit' || debt <= 0
  const takeDeposit = depositMissing && depositAmount > 0 && (depositOnly || withDeposit)
  return {
    choice: active.id,
    amount,
    deposit: takeDeposit ? depositAmount : 0,
    depositBox: depositMissing && depositAmount > 0 && !depositOnly,
  }
}

/** The main button's words: "Record 34 000 ₸ + deposit", "Record 34 000 ₸",
 *  "Record deposit 10 000 ₸", or "Enter the amount" when there is nothing to record. */
export function mainLabel(plan: Pick<PayPlan, 'amount' | 'deposit'>): 'both' | 'amount' | 'deposit' | 'none' {
  if (plan.amount > 0 && plan.deposit > 0) return 'both'
  if (plan.amount > 0) return 'amount'
  if (plan.deposit > 0) return 'deposit'
  return 'none'
}

type Candidate = Pick<Booking, 'status' | 'total_price' | 'paid_amount' | 'deposit_owed' | 'check_in' | 'guest_name' | 'guest_phone'>

/** "Who is paying": everyone who owes for the stay or whose deposit has not come,
 *  the nearest arrival first, found by a part of the name or of the phone.
 *  Minibar orders are paid on the order itself, so they do not put a guest here. */
export function payCandidates<T extends Candidate>(bookings: T[], query: string): T[] {
  const text = query.trim().toLowerCase()
  const digits = text.replace(/\D/g, '')
  return bookings
    .filter((booking) => booking.status !== 'cancelled')
    .filter((booking) => booking.total_price - (booking.paid_amount ?? 0) > 0 || (booking.deposit_owed ?? 0) > 0)
    .filter(
      (booking) =>
        !text ||
        (booking.guest_name ?? '').toLowerCase().includes(text) ||
        (digits !== '' && (booking.guest_phone ?? '').replace(/\D/g, '').includes(digits)),
    )
    .sort((a, b) => a.check_in.localeCompare(b.check_in))
}
