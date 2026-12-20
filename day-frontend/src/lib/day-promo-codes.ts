/** The rules of Day's promo codes screen, kept apart from the page so they can be tested. */

import { format, parseISO } from 'date-fns'
import type { DayPromoCode } from '../api/day'
import type { HostDayCode } from '../api/promo-codes'
import { dateLocale } from './date-locale'
import { isExpired, isUsedUp, savedStatus } from './promo-codes'
import { wallClock } from './property-overview'

/** Day's own day, "YYYY-MM-DD": the staff have no host's time zone, the codes are Day's. */
export const dayToday = () => wallClock(new Date(), 'Asia/Almaty').slice(0, 10)

export type DayCodeState = 'working' | 'expired' | 'usedUp' | 'off'

/** Switched off wins over expired: a code that is off is off, whatever its date says. A code whose bookings in all
 *  are taken is not «working»: nobody can book with it. `today` is Day's own day. */
export function dayCodeState(
  p: Pick<DayPromoCode, 'is_active' | 'book_until' | 'uses' | 'max_uses'>,
  today: string,
): DayCodeState {
  if (!p.is_active) return 'off'
  if (isExpired(p, today)) return 'expired'
  return isUsedUp(p) ? 'usedUp' : 'working'
}

/** The words for a code's empty list of hosts, or null when it has hosts. A code with bookings and no host now has
 *  hosts that agreed and left: their bookings stay in the total, so «nobody agreed» would be false. */
export function noParticipantsKey(participants: number, uses: number): string | null {
  if (participants > 0) return null
  return uses > 0 ? 'admin.promo.noParticipantsLeft' : 'admin.promo.noParticipants'
}

/** «3», or with a limit «3 из 50»: `say` turns a key and its values into words. */
export function totalLine(
  p: Pick<DayPromoCode, 'uses' | 'max_uses'>,
  say: (key: string, values?: Record<string, string | number>) => string,
): string {
  return p.max_uses === null ? String(p.uses) : say('admin.promo.totalOf', { uses: p.uses, max: p.max_uses })
}

/** A date for the list («31 янв 2027») or in full for the code's page («31 января 2027»). The year is always written:
 *  a code lives across the turn of the year. */
export function dayLabel(iso: string, language: string, full = false): string {
  const en = language === 'en'
  const pattern = full ? (en ? 'MMMM d, yyyy' : 'd MMMM yyyy') : en ? 'MMM d, yyyy' : 'd MMM yyyy'
  return format(parseISO(iso), pattern, { locale: dateLocale(language) })
}

/** What a host sees of a Day code. Off wins over expired, as in Day's own list. */
export type HostDayState = 'working' | 'expired' | 'off'

export const hostDayState = (c: Pick<HostDayCode, 'is_active' | 'expired'>): HostDayState =>
  !c.is_active ? 'off' : c.expired ? 'expired' : 'working'

/** What stands at the end of a row: the owner's switch, a switch that cannot be turned on (and why), or for a manager
 *  only the word that the owner decides. A company that joined can always leave, whatever the code's state. */
export type HostDayControl = 'switch' | 'blocked' | 'owner'

export function hostDayControl(c: Pick<HostDayCode, 'is_active' | 'expired' | 'joined'>, isOwner: boolean): HostDayControl {
  if (!isOwner) return 'owner'
  return c.joined || hostDayState(c) === 'working' ? 'switch' : 'blocked'
}

/** The discount as a sentence takes it, "7 %" or "3 000 ₸": the label of the lists, without its minus. */
export const discountWords = (label: string) => label.replace(/^[−-]/, '')

/** What a refused change of participation means: the code stopped working, the role is not the owner's, or anything else. */
export type JoinFailure = 'closed' | 'owner' | 'failed'

export function joinFailure(error: unknown): JoinFailure {
  const status = savedStatus(error)
  return status === 409 ? 'closed' : status === 403 ? 'owner' : 'failed'
}
