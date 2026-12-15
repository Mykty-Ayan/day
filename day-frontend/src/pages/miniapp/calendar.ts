/** The month calendar of a new booking: the days a month shows, what a tap on a
 *  day does to the dates, and the start hour offered first. */

/** A month's days in weeks from Monday; null fills the week before the 1st. */
export function monthCells(month: Date): (Date | null)[] {
  const year = month.getFullYear()
  const index = month.getMonth()
  const lead = (new Date(year, index, 1).getDay() + 6) % 7
  const days = new Date(year, index + 1, 0).getDate()
  return [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, day) => new Date(year, index, day + 1)),
  ]
}

/** Check-in and check-out as yyyy-mm-dd; `to` is null while the check-out day is being picked. */
export interface Stay {
  from: string
  to: string | null
}

/** The first tap is the check-in, the next later day the check-out. Any other tap starts over. */
export function pickDay(stay: Stay, day: string): Stay {
  if (stay.to === null && day > stay.from) return { from: stay.from, to: day }
  return { from: day, to: null }
}

/** Where a day stands in the stay, for its look and its label. */
export function dayRole(stay: Stay, day: string): 'checkIn' | 'checkOut' | 'inside' | null {
  if (day === stay.from) return 'checkIn'
  if (stay.to === null) return null
  if (day === stay.to) return 'checkOut'
  return day > stay.from && day < stay.to ? 'inside' : null
}

const pad = (value: number) => String(value).padStart(2, '0')

/** The start offered first: the next whole hour today, noon on another day. */
export function firstStart(day: string, now: Date): string {
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  if (day !== today) return '12:00'
  return `${pad(Math.min(23, now.getHours() + 1))}:00`
}

/** "Now", to five minutes: a guest standing at the door. */
export function nowStart(now: Date): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes() - (now.getMinutes() % 5))}`
}
