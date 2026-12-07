/** The "Who wrote on WhatsApp" list: which chat a number is, and when a chat was. */

import type { RecentChat } from '../../api/recentChats'
import { phoneDigits } from '../../lib/phone'
import { formatDayMonth, formatTime, intlLocale, toISODate } from './format'

/** The chat this number is, however the number was written. */
export function chatFor(chats: RecentChat[], phone: string): RecentChat | undefined {
  const digits = phoneDigits(phone)
  return digits ? chats.find((chat) => phoneDigits(chat.phone) === digits) : undefined
}

/**
 * When the last message came, as a chat list says it: "14:20" today, "yesterday",
 * "ср" this week, "28 ноя" before.
 */
export function chatWhen(at: string, now: Date, language: string, yesterday: string): string {
  const day = new Date(at)
  const daysAgo = Math.round(
    (new Date(toISODate(now)).getTime() - new Date(toISODate(day)).getTime()) / 86_400_000,
  )
  if (daysAgo <= 0) return formatTime(at, language)
  if (daysAgo === 1) return yesterday
  if (daysAgo < 7) return day.toLocaleDateString(intlLocale(language), { weekday: 'short' }).replace(/\./g, '')
  return formatDayMonth(at, language)
}
