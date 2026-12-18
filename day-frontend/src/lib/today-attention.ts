/** What the Today screen puts first: what someone has to deal with today. */

import { rowDebt } from '../pages/miniapp/money'
import type { Booking, BookingSource, BookingStatus, TodayChecks } from '../types/booking'
import type { CleaningTask } from '../types/cleaning'

const day = (value: string) => value.slice(0, 10)
const live = (bookings: Booking[]) => bookings.filter((booking) => booking.status !== 'cancelled')

/** The statuses that hold a night. One checked out left early, whatever its dates say. */
const HOLDS: BookingStatus[] = ['pending', 'confirmed', 'checked_in']

type Closure = { start_date: string; end_date: string }
type Row = { id: string; status: string; blocks?: Closure[]; bookings: Pick<Booking, 'status' | 'check_in' | 'check_out' | 'source'>[] }

export type Night<Flat> = { day: string; taken: Flat[]; closed: Flat[]; free: Flat[] }

/** Each night, the active flats apart: taken, closed (repairs, the owner's own guests, a
 *  platform's booking) and free to sell. A stay takes a night by its dates, not by how it
 *  was sold: hours that end by evening leave the night free, and a 22:00-02:00 stay takes
 *  it. A guest nobody marked in still holds the night: the flat cannot be sold over that
 *  booking. A closure's end_date is the day after its last night. */
export function nightsAhead<Flat extends Row>(rows: Flat[], days: string[]): Night<Flat>[] {
  const active = rows.filter((row) => row.status === 'active')
  return days.map((night) => {
    const holds = (row: Flat) =>
      row.bookings.some((booking) => HOLDS.includes(booking.status) && day(booking.check_in) <= night && day(booking.check_out) > night)
    const shut = (row: Flat) => (row.blocks ?? []).some((block) => block.start_date <= night && night < block.end_date)
    const left = active.filter((row) => !holds(row))
    return { day: night, taken: active.filter(holds), closed: left.filter(shut), free: left.filter((row) => !shut(row)) }
  })
}

export type SourceGroup = 'direct' | 'booking' | 'airbnb' | 'other'

/** The guest's own way to the company (by hand, the CRM, the site, a personal link), then
 *  each platform, then the rest: few enough parts for a ring, colours that stay apart. */
const GROUP: Record<BookingSource, SourceGroup> = {
  direct: 'direct',
  crm: 'direct',
  site: 'direct',
  catalog: 'direct',
  offer: 'direct',
  booking: 'booking',
  airbnb: 'airbnb',
  other: 'other',
}
const GROUPS: SourceGroup[] = ['direct', 'booking', 'airbnb', 'other']

/** Where guests came from, a colour each, the same on every screen that shows the split.
 *  Three hues that stay apart for every reader (checked with the dataviz palette script,
 *  every pair, light surface) and a grey for the rest; the legend names each part. */
export const GROUP_COLOR: Record<SourceGroup, string> = {
  direct: '#00b894',
  booking: '#257de0',
  airbnb: '#f47230',
  other: 'color-mix(in srgb, var(--color-ink-muted) 45%, transparent)',
}

/** The nights ahead by where their guests came from, in that fixed order: a part keeps its
 *  place and its colour whatever its size. Counted as the nights are: active flats, stays
 *  that hold the night. */
export function sourcesAhead(rows: Row[], days: string[]): { group: SourceGroup; nights: number }[] {
  const nights = new Map<SourceGroup, number>()
  for (const row of rows) {
    if (row.status !== 'active') continue
    for (const booking of row.bookings) {
      if (!HOLDS.includes(booking.status)) continue
      const held = days.filter((night) => day(booking.check_in) <= night && day(booking.check_out) > night).length
      const group = GROUP[booking.source] ?? 'other'
      if (held > 0) nights.set(group, (nights.get(group) ?? 0) + held)
    }
  }
  return GROUPS.filter((group) => nights.has(group)).map((group) => ({ group, nights: nights.get(group) ?? 0 }))
}

export type Progress = { done: number; total: number }

/** How far today's arrivals and departures got, each booking once. The server lists only
 *  who is still to come as check-ins: one marked in today has moved to the house, or, by
 *  the hour, already to the check-outs. An hourly stay that comes and goes today is an
 *  arrival and a departure both, as a hotel counts day use. */
export function dayProgress(checks: TodayChecks, today: string): { arrivals: Progress; departures: Progress } {
  const count = (bookings: Booking[], done: BookingStatus[]): Progress => {
    const stays = live(bookings).filter((booking, index, all) => all.findIndex((other) => other.id === booking.id) === index)
    return { done: stays.filter((booking) => done.includes(booking.status)).length, total: stays.length }
  }
  const arriving = [...checks.check_ins, ...checks.in_house, ...checks.check_outs].filter((booking) => day(booking.check_in) === today)
  return {
    arrivals: count(arriving, ['checked_in', 'checked_out', 'completed']),
    departures: count(checks.check_outs, ['checked_out', 'completed']),
  }
}

/** Stays sold by the hour on today's lists. They are counted apart from the nights,
 *  as hotels count day use: one flat can take several in a day. */
export function hourlyStays(checks: TodayChecks): number {
  const stays = live([...checks.check_ins, ...checks.check_outs, ...checks.in_house])
  return new Set(stays.filter((booking) => booking.rental_mode === 'hourly').map((booking) => booking.id)).size
}

/** What guests still owe: today's and those who left owing. */
export function totalDebt(items: AttentionItem[]): number {
  return items.reduce((total, item) => total + (item.kind === 'debt' ? item.amount : 0), 0)
}

export type StayStage = 'arrives' | 'leaves' | 'staying' | 'left' | 'notArrived'

/** A cleaning nobody has taken, and the arrival in its flat that it has to beat. */
export type FreeCleaning = CleaningTask & { arrivesAt?: string; late: boolean }

export type AttentionItem =
  | { kind: 'overbooking'; booking: Booking; stage: StayStage }
  | { kind: 'debt'; booking: Booking; stage: StayStage; amount: number; orders: number }
  | { kind: 'noCleaner'; tasks: FreeCleaning[] }
  | { kind: 'lateCleaning'; task: CleaningTask }
  | { kind: 'unclosed'; booking: Booking }

const clock = (value: string | null | undefined) => value?.slice(11, 16) ?? ''
// Sorted as text: after any time of day.
const SOME_TIME_TODAY = '98'
const NOT_TODAY = '99'
const OVERDUE = '00'

/** When today this has to be dealt with. */
function dueAt(item: AttentionItem): string {
  if (item.kind === 'lateCleaning' || item.kind === 'unclosed') return OVERDUE
  if (item.kind === 'noCleaner') {
    if (item.tasks.some((task) => task.late)) return OVERDUE
    const times = item.tasks.flatMap((task) => [task.arrivesAt, task.scheduled_time?.slice(0, 5)].filter((time) => time != null))
    return times.sort()[0] ?? SOME_TIME_TODAY
  }
  if (item.stage === 'leaves') return clock(item.booking.check_out)
  if (item.stage === 'arrives') return clock(item.booking.check_in)
  return NOT_TODAY
}

/** A double booking first, the rest by the hour it comes due: what is overdue from a
 *  past day at once, a cleaning before an arrival by that arrival, old debts last. A booking stands
 *  in several of today's lists and counts once; free cleanings make one row. */
export function attentionItems(checks: TodayChecks, tasks: CleaningTask[], today: string): AttentionItem[] {
  const listed = [
    ...checks.check_ins.map((booking) => ({ booking, stage: 'arrives' as const })),
    ...checks.check_outs.map((booking) => ({ booking, stage: 'leaves' as const })),
    ...checks.in_house.map((booking) => ({ booking, stage: 'staying' as const })),
    ...(checks.unclosed ?? []).map((booking) => ({
      booking,
      stage: booking.status === 'checked_in' ? ('left' as const) : ('notArrived' as const),
    })),
    ...(checks.past_debts ?? []).map((booking) => ({ booking, stage: 'left' as const })),
  ].filter(({ booking }) => booking.status !== 'cancelled')
  const stays = listed.filter(({ booking }, index) => listed.findIndex((stay) => stay.booking.id === booking.id) === index)

  const overbooked = stays.filter(({ booking, stage }) => booking.overbooking && !['left', 'notArrived'].includes(stage))
  const owing = stays.flatMap((stay) => {
    const debt = rowDebt(stay.booking)
    return debt ? [{ ...stay, amount: debt.total, orders: debt.orders }] : []
  })
  const unassigned = tasks
    .filter((task) => task.status === 'pending' && !task.cleaner_id)
    .map((task) => ({
      ...task,
      late: !task.scheduled_date || task.scheduled_date < today,
      arrivesAt: live(checks.check_ins)
        .filter((booking) => booking.property_id === task.property_id)
        .map((booking) => clock(booking.check_in))
        .sort()[0],
    }))

  const late = tasks.filter(
    (task) =>
      task.cleaner_id && !['done', 'verified'].includes(task.status) && task.scheduled_date && task.scheduled_date < today,
  )

  const timed: AttentionItem[] = [
    ...live(checks.unclosed ?? []).map((booking) => ({ kind: 'unclosed' as const, booking })),
    ...late.map((task) => ({ kind: 'lateCleaning' as const, task })),
    ...owing.map((item) => ({ kind: 'debt' as const, ...item })),
    ...(unassigned.length > 0 ? [{ kind: 'noCleaner' as const, tasks: unassigned }] : []),
  ]
  return [
    ...overbooked.map((stay) => ({ kind: 'overbooking' as const, ...stay })),
    ...timed.sort((a, b) => dueAt(a).localeCompare(dueAt(b))),
  ]
}
