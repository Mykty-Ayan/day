/** What the guest's cabinet (/me) decides without a screen: which sign-in answer means «share your
 *  number», the wait for that number, and a stay's state in words. */

import { isAxiosError } from 'axios'
import type { GuestStayItem } from '../api/guest-app'

/** The sign-in's 404 `no_phone`: Day has no number for this Telegram yet. */
export function isNoPhone(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 404 && error.response.data?.detail?.code === 'no_phone'
}

/** After the guest said yes to the number's popup, the bot's webhook needs a moment to save it:
 *  try `attempt` (a sign-in; true when it worked) every second for up to 20 seconds.
 *  False when the number did not come, or the screen went away (`cancelled`). */
export async function waitForNumber(
  attempt: () => Promise<boolean>,
  sleep: (ms: number) => Promise<void>,
  cancelled: () => boolean = () => false,
  everyMs = 1000,
  limitMs = 20_000,
): Promise<boolean> {
  for (let waited = 0; waited < limitMs; waited += everyMs) {
    await sleep(everyMs)
    if (cancelled()) return false
    if (await attempt()) return true
  }
  return false
}

export type StayTone = 'ok' | 'warn' | 'white' | 'neutral'

/** The chip on a stay: its tone and the string that says it. `until`: the host's time a hold ends
 *  («14:30», or the date too when it is not today). */
export function stayChip(
  state: GuestStayItem['state'],
  until: string | null,
): { tone: StayTone; key: string; params?: { until: string } } | null {
  switch (state) {
    case 'waiting_deposit':
      return until
        ? { tone: 'warn', key: 'guestMe.stateWaitingUntil', params: { until } }
        : { tone: 'warn', key: 'guestMe.stateWaiting' }
    case 'confirmed':
      return { tone: 'white', key: 'guestMe.stateConfirmed' }
    case 'paid':
      return { tone: 'ok', key: 'guestMe.statePaid' }
    case 'past':
      return { tone: 'neutral', key: 'guestMe.statePast' }
    default:
      return null
  }
}

/** When a hold ends, as «14:30» on the host's own day (`today`, yyyy-MM-dd, there), else with the date.
 *  `payUntil` is the host's wall clock with no zone, as the server sends it. */
export function holdEnds(payUntil: string | null, today: string, dateLabel: (iso: string) => string): string | null {
  if (!payUntil) return null
  const time = payUntil.slice(11, 16)
  return payUntil.slice(0, 10) === today ? time : `${dateLabel(payUntil.slice(0, 10))}, ${time}`
}

/** The bot's chat with /start g: the bot answers with its «Отправить номер» button, which a chat
 *  opened without it may not show. */
export function botLink(bot: string | null): string | null {
  return bot ? `https://t.me/${bot}?start=g` : null
}

/** «15:00–18:00» of a stay by the hour, read from the host's wall-clock strings (no zone, no conversion);
 *  past midnight it stays «22:00–01:00». */
export function hourRange(checkIn: string, checkOut: string): string {
  return `${checkIn.slice(11, 16)}–${checkOut.slice(11, 16)}`
}
