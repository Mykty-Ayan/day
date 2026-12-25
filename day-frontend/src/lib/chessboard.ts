/** What the chessboard draws: which days a bar covers, which lane it takes, a night's price. */

import type { PricingConfig } from '../types/property'

/** yyyy-mm-dd of a date or a date-time. */
export const dayOf = (value: string) => value.slice(0, 10)

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d + n)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** The days a bar covers, [start, end): a stay ends on its check-out morning, and a few
 *  hours within one day still take that whole day. */
export function barDays(checkIn: string, checkOut: string): { start: string; end: string } {
  const start = dayOf(checkIn)
  const end = dayOf(checkOut)
  return { start, end: end > start ? end : addDays(start, 1) }
}

interface Stay {
  id: string
  check_in: string
  check_out: string
  rental_mode?: string
  status?: string
}

// A guest by the night who leaves at this hour or later holds the evening: half of the check-out
// day's cell. A usual late check-out (15:00) leaves the day's cell free, as before.
const EVENING = '18:00'
const leavesInTheEvening = (stay: { check_out: string }) => stay.check_out.slice(11, 16) >= EVENING

/** A night's price in its cell, «27k ₸»: a cell is 34–40 px wide, so thousands are a «k», not
 *  «тыс.»; the sign after the number, as in all Day money. The legend shows the same. */
export function cellPrice(value: number, sign: string): string {
  const short = value / 1000
  const number =
    value >= 10000 ? `${Math.round(short)}k` : value >= 1000 ? `${Number.isInteger(short) ? short : short.toFixed(1)}k` : `${Math.round(value)}`
  return `${number}\u202f${sign}`
}

/** Days from 1970-01-01 to a yyyy-mm-dd: the grid's x axis. */
export function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86400000
}

// The hour of a date-time as a share of the day; a bare date is its midnight.
const dayShare = (value: string) =>
  value.length > 10 ? (Number(value.slice(11, 13)) + Number(value.slice(14, 16)) / 60) / 24 : 0

/** Where a bar lies on the x axis, in days: a stay by the night takes the cells of its
 *  nights, whatever the hours, so stays of as many nights are as long and a night's cell
 *  is its price's. The check-out day stays free for hours or the next guest, but for one
 *  who leaves in the evening: half of that day's cell is theirs. The hours are in the
 *  booking's panel. Hours take their whole days. */
export function barSpan(stay: Stay): { start: number; end: number } {
  const { start, end } = barDays(stay.check_in, stay.check_out)
  const evening = stay.rental_mode !== 'hourly' && stay.status !== 'cancelled' && end === dayOf(stay.check_out) && leavesInTheEvening(stay)
  return { start: dayNumber(start), end: dayNumber(end) + (evening ? 0.5 : 0) }
}

/** Where a row's bars lie. As barSpan, but a guest who comes after one gone the same evening
 *  takes the other half of that day's cell: the night is sold again, and the row stays one
 *  lane high (the owner's word, 25 Dec 2026). */
export function rowSpans(stays: Stay[]): Map<string, { start: number; end: number }> {
  const spans = new Map(stays.map((stay) => [stay.id, barSpan(stay)]))
  const evenings = stays.filter((stay) => !Number.isInteger(spans.get(stay.id)?.end))
  for (const stay of stays) {
    const span = spans.get(stay.id)
    const after = evenings.some((gone) => gone.id !== stay.id && dayOf(gone.check_out) === dayOf(stay.check_in) && gone.check_out <= stay.check_in)
    if (span && after && stay.rental_mode !== 'hourly') spans.set(stay.id, { ...span, start: span.start + 0.5 })
  }
  return spans
}

/** One lane per bar: a bar goes on the first lane where it overlaps no other, so two
 *  hourly stays on one day, or two stays sold twice, sit one under the other.
 *  Greedy by the start: the fewest lanes for intervals. */
export function assignLanes(stays: Stay[]): { lane: Map<string, number>; count: number } {
  const lane = new Map<string, number>()
  const laneEnds: number[] = []
  const spans = [...rowSpans(stays)].map(([id, span]) => ({ id, ...span }))
  spans.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
  for (const span of spans) {
    let free = laneEnds.findIndex((laneEnd) => laneEnd <= span.start)
    if (free < 0) free = laneEnds.length
    laneEnds[free] = span.end
    lane.set(span.id, free)
  }
  return { lane, count: Math.max(1, laneEnds.length) }
}

export type BarTone = 'late' | 'inHouse' | 'confirmed' | 'pending' | 'done' | 'cancelled'

/** A bar's colour says whether it needs a hand, as on Mews' timeline: a guest who should
 *  have come or gone by now is late; the rest by where the stay is. */
export function barTone(stay: { status: string; check_in: string; check_out: string; rental_mode?: string }, now: string): BarTone {
  if (stay.status === 'cancelled') return 'cancelled'
  if (stay.status === 'checked_out' || stay.status === 'completed') return 'done'
  if (stay.status === 'checked_in') return stay.check_out < now ? 'late' : 'inHouse'
  // Not come by the end of the arrival day; for a few hours, by their start.
  if (stay.rental_mode === 'hourly' ? stay.check_in.slice(0, 16) <= now.slice(0, 16) : dayOf(stay.check_in) < dayOf(now)) return 'late'
  return stay.status === 'pending' ? 'pending' : 'confirmed'
}

/** What the guest still owes; a cancelled stay owes nothing here. */
export function owes(stay: { status: string; total_price: number; paid_amount?: number }): number {
  if (stay.status === 'cancelled') return 0
  return Math.max(0, Number(stay.total_price) - Number(stay.paid_amount ?? 0))
}

/** The nights the weekend markup goes on, by Date.getDay(): Friday's and Saturday's,
 *  until the company's own choice is known (settings.weekend_nights). */
export const WEEKEND_NIGHTS: readonly number[] = [5, 6]

/** The company's weekend nights, from the server's Monday-0 numbers to Date.getDay(). */
export function weekendDays(serverNights?: readonly number[] | null): number[] {
  return serverNights ? serverNights.map((night) => (night + 1) % 7) : [...WEEKEND_NIGHTS]
}

/** What came in over the price, to give back; on a cancelled stay all that came in,
 *  as bookingMoney counts it. */
export function toReturn(stay: { status: string; total_price: number; paid_amount?: number }): number {
  const paid = Number(stay.paid_amount ?? 0)
  return stay.status === 'cancelled' ? Math.max(0, paid) : Math.max(0, paid - Number(stay.total_price))
}

/** A night's usual price, as the server counts it: the season's or the base one, and the
 *  weekend markup on Friday and Saturday nights. A price set on the calendar comes first. */
export function nightlyRate(
  pricing: PricingConfig | null | undefined,
  day: string,
  custom?: number,
  weekend: readonly number[] = WEEKEND_NIGHTS,
): number | null {
  if (custom !== undefined) return custom
  if (!pricing) return null
  const season = pricing.seasonal_prices.find((s) => s.start_date <= day && day <= s.end_date)
  const [y, m, d] = day.split('-').map(Number)
  const weekday = new Date(y, m - 1, d).getDay()
  const markup = weekend.includes(weekday) && pricing.weekend_markup > 0 ? pricing.weekend_markup : 0
  return (season ? season.price : pricing.base_price) + markup
}

/** The nights from first to last, both included. */
export function nightsBetween(first: string, last: string): string[] {
  const nights: string[] = []
  for (let day = first; day <= last; day = addDays(day, 1)) nights.push(day)
  return nights
}

/** A flat's stays and closed nights that take any of the picked nights, first to last.
 *  A stay counts by its hours against the nights' own, from the flat's check-in hour
 *  of the first to its check-out hour after the last (14:00 and 12:00 by default):
 *  hours in the morning before the first night leave it free. A cancelled or completed
 *  stay holds no night, as the server counts it. */
export function busyOn<B extends { status: string; check_in: string; check_out: string }, C extends { start_date: string; end_date: string }>(
  row: { bookings: B[]; blocks?: C[]; property?: { check_in_hour?: number; check_out_hour?: number } },
  first: string,
  last: string,
): { bookings: B[]; blocks: C[] } {
  const after = addDays(last, 1)
  const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00:00`
  const [inAt, outAt] = [clock(row.property?.check_in_hour ?? 14), clock(row.property?.check_out_hour ?? 12)]
  // A bare date is at the flat's hours.
  const at = (value: string, hour: string) => (value.length > 10 ? value.slice(0, 19) : `${value}T${hour}`)
  const [from, to] = [`${first}T${inAt}`, `${after}T${outAt}`]
  return {
    bookings: row.bookings.filter((booking) => {
      if (booking.status === 'cancelled' || booking.status === 'completed') return false
      return at(booking.check_in, inAt) < to && from < at(booking.check_out, outAt)
    }),
    blocks: (row.blocks ?? []).filter((block) => block.start_date < after && first < block.end_date),
  }
}

/** The hour ("23:00") from which picked nights are free, when all that holds them is a guest
 *  who leaves in the evening of the first; null when they are free or taken otherwise. */
export function freeFromEvening(row: Parameters<typeof busyOn>[0], first: string, last: string): string | null {
  const { bookings, blocks } = busyOn(row, first, last)
  if (bookings.length !== 1 || blocks.length > 0) return null
  const [stay] = bookings
  return dayOf(stay.check_out) === first && leavesInTheEvening(stay) ? stay.check_out.slice(11, 16) : null
}

// Minutes from a day's midnight to a date-time, held to that day.
function minuteOn(value: string, day: string): number {
  if (dayOf(value) < day) return 0
  if (dayOf(value) > day) return 1440
  return Math.round(dayShare(value) * 1440)
}

export const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** A day's stays by the hour as minutes of that day, by their start: the cell's strip
 *  and the day's panel. A stay over midnight shows on both days. */
export function hoursOn<S extends Stay & { status: string }>(stays: S[], day: string): { stay: S; from: number; to: number }[] {
  return stays
    .filter((stay) => stay.rental_mode === 'hourly' && stay.status !== 'cancelled')
    .map((stay) => ({ stay, from: minuteOn(stay.check_in, day), to: minuteOn(stay.check_out, day) }))
    .filter((part) => part.to > part.from)
    .sort((a, b) => a.from - b.from)
}

// The server's default check-out hour, where a closed time starts and ends.
const CLOSED_FROM = '12:00:00'

/** The hours of a day no stay holds, an hour or longer, "14:00"–"16:00": where one more
 *  stay by the hour fits. Today's start from the next whole hour. */
export function freeWindows(
  stays: (Pick<Stay, 'check_in' | 'check_out'> & { status: string })[],
  day: string,
  now?: string,
  closed: { start_date: string; end_date: string; starts_at?: string | null; ends_at?: string | null }[] = [],
): { from: string; to: string; hours: number }[] {
  const held = [
    ...stays.filter((stay) => stay.status !== 'cancelled' && stay.status !== 'completed'),
    // A closed time runs as it was made (blocks.py): from the check-out hour of its
    // first day to that of its last; an old one without its bounds, from noon.
    ...closed.map((block) => ({
      check_in: block.starts_at ?? `${block.start_date}T${CLOSED_FROM}`,
      check_out: block.ends_at ?? `${block.end_date}T${CLOSED_FROM}`,
    })),
  ]
    .map((stay) => ({ from: minuteOn(stay.check_in, day), to: minuteOn(stay.check_out, day) }))
    .filter((part) => part.to > part.from)
    .sort((a, b) => a.from - b.from)
  let start = now && dayOf(now) === day ? Math.ceil(minuteOn(now, day) / 60) * 60 : 0
  if (now && dayOf(now) > day) start = 1440
  const windows: { from: string; to: string; hours: number }[] = []
  for (const part of [...held, { from: 1440, to: 1440 }]) {
    if (part.from - start >= 60) {
      windows.push({ from: clock(start), to: clock(part.from), hours: Math.floor((part.from - start) / 60) })
    }
    start = Math.max(start, part.to)
  }
  return windows
}

/** Nights in a row as the server takes a range, [start, end): the picked nights of
 *  some weekdays break into runs, one write each. */
export function nightRuns(nights: string[]): { start_date: string; end_date: string }[] {
  const runs: { start_date: string; end_date: string }[] = []
  for (const night of [...nights].sort()) {
    const last = runs[runs.length - 1]
    if (last && last.end_date === night) last.end_date = addDays(night, 1)
    else runs.push({ start_date: night, end_date: addDays(night, 1) })
  }
  return runs
}

/** Nights at the price each gets, as few writes as can be: consecutive nights at one
 *  price go in one, as `nightRuns` does for one price. */
export function priceRuns(prices: { night: string; price: number }[]): { start_date: string; end_date: string; price: number }[] {
  const runs: { start_date: string; end_date: string; price: number }[] = []
  for (const { night, price } of [...prices].sort((a, b) => a.night.localeCompare(b.night))) {
    const last = runs[runs.length - 1]
    if (last && last.end_date === night && last.price === price) last.end_date = addDays(night, 1)
    else runs.push({ start_date: night, end_date: addDays(night, 1), price })
  }
  return runs
}

/** The days a flat has stays by the hour on: one cell each, however many stays. */
export function hourlyDays(stays: (Stay & { status: string })[]): string[] {
  const days = new Set<string>()
  for (const stay of stays) {
    if (stay.rental_mode !== 'hourly' || stay.status === 'cancelled') continue
    for (const day of nightsBetween(dayOf(stay.check_in), dayOf(stay.check_out))) {
      if (hoursOn([stay], day).length > 0) days.add(day)
    }
  }
  return [...days]
}

/** A flat's row: its bars by the night on lanes, and where each day of hours goes.
 *  A day of hours is one cell on the nights' lane. On a stay's check-in day its first
 *  night takes the cell: the hours go inside the bar, at its start (inside); a bar of
 *  one night has no room for them, so it carries a clock and the day opens from it
 *  (clocks). A cancelled stay holds no night, as the server counts it; a completed one
 *  is still drawn where it was, and its arrival day's hours stay inside it. */
export function rowLayout(stays: (Stay & { status: string })[]): {
  lane: Map<string, number>
  count: number
  spans: Map<string, { start: number; end: number }>
  days: string[]
  inside: Map<string, string>
  clocks: Set<string>
} {
  const nights = stays.filter((stay) => stay.rental_mode !== 'hourly')
  const holding = nights.filter((stay) => stay.status !== 'cancelled')
  const oneNight = (stay: Stay) => barDays(stay.check_in, stay.check_out).end === addDays(dayOf(stay.check_in), 1)
  const arriving = new Map(holding.filter((stay) => !oneNight(stay)).map((stay) => [dayOf(stay.check_in), stay.id]))
  const clocked = new Map(holding.filter(oneNight).map((stay) => [dayOf(stay.check_in), stay.id]))
  const all = hourlyDays(stays)
  const days = all.filter((day) => !clocked.has(day))
  const lanes = assignLanes([
    ...nights,
    ...days.filter((day) => !arriving.has(day)).map((day) => ({ id: `h:${day}`, check_in: day, check_out: day, rental_mode: 'hourly' })),
  ])
  const inside = new Map<string, string>()
  for (const day of days) {
    const stayId = arriving.get(day)
    if (!stayId) continue
    lanes.lane.set(`h:${day}`, lanes.lane.get(stayId) ?? 0)
    inside.set(stayId, day)
  }
  const clocks = new Set(all.filter((day) => clocked.has(day)).map((day) => clocked.get(day) as string))
  return { ...lanes, spans: rowSpans(nights), days, inside, clocks }
}

/** Flats in the company's order; those it did not place after, by name. */
export function byCompanyOrder<R extends { property: { internal_name: string; position?: number | null } }>(rows: R[]): R[] {
  const place = (row: R) => row.property.position ?? Number.MAX_SAFE_INTEGER
  return [...rows].sort((a, b) => place(a) - place(b) || a.property.internal_name.localeCompare(b.property.internal_name))
}
