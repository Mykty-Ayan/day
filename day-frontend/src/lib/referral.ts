/** The guests' «Друзьям» page decided without a screen: what the card of progress says for each state of the
 *  discounts, and how «Поделиться» passes the invitation on. */

import type { GuestReferral } from '../api/guest-app'

/** The most a discount for friends takes off one booking, as the server counts it. */
export const REWARD_CAP = 10_000
/** One discount is 10 %; a booking takes two at most. */
export const REWARD_PERCENT = 10
export const REWARDS_PER_BOOKING = 2

/** A circle of the card: «on» is a discount in hand, «next» the one a friend more would bring, «more» the ones
 *  past the two a booking can take. */
export type Pip = { kind: 'off' } | { kind: 'on' } | { kind: 'next'; label: string } | { kind: 'more'; label: string }

export interface FriendsCard {
  pips: Pip[]
  /** A key of `guestMe` and what it takes; `count` picks its plural form. */
  title: { key: string; params: { count?: number; percent?: number } }
  /** More lines under the title, each a key of `guestMe`, in order. */
  notes: { key: string; params?: { count: number } }[]
  /** «Скидка действует до …» for one discount, «Ближайшая — до …» for more; null without any. */
  until: { key: string; date: string } | null
  limit: boolean
}

/** The card by `available` (what the guest may spend), not by `friends_came`: a friend whose discount was spent or
 *  burned out came, and gives nothing now. */
export function friendsCard(r: Pick<GuestReferral, 'friends_came' | 'available' | 'percent' | 'burns_at' | 'limit_reached'>): FriendsCard {
  const { friends_came: came, available, percent } = r
  const notes: FriendsCard['notes'] = []
  let title: FriendsCard['title']
  let pips: Pip[]

  if (available === 0) {
    pips = [{ kind: 'off' }, { kind: 'off' }]
    if (came === 0) {
      title = { key: 'friendsNone', params: {} }
      notes.push({ key: 'friendsNoneHint' })
    } else {
      title = { key: 'friendsSpent', params: {} }
      notes.push({ key: 'friendsSpentHint', params: { count: came } })
    }
  } else {
    // Equal: everyone who came still gives a discount, and the title says who came. Otherwise some were spent.
    title = came === available ? { key: 'friendsCame', params: { count: came, percent } } : { key: 'friendsKept', params: { percent } }
    if (came !== available) notes.push({ key: 'friendsKeptHint', params: { count: came } })
    if (available === 1) notes.push({ key: 'friendsOneMore' })
    if (available === 3) notes.push({ key: 'friendsThirdWaits' })
    if (available > 3) notes.push({ key: 'friendsRestWait' })
    pips =
      available === 1
        ? [{ kind: 'on' }, { kind: 'next', label: `${REWARD_PERCENT * 2}\u00a0%` }]
        : [{ kind: 'on' }, { kind: 'on' }, ...(available > REWARDS_PER_BOOKING ? [{ kind: 'more' as const, label: `+${available - REWARDS_PER_BOOKING}` }] : [])]
  }
  const until = r.burns_at ? { key: available > 1 ? 'friendsUntilNearest' : 'friendsUntil', date: r.burns_at } : null
  return { pips, title, notes, until, limit: r.limit_reached }
}

/** `yyyy-MM-dd` as the guest reads a date: «6 января 2028» (the Russian «г.» left off). */
export function burnDate(iso: string, locale: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(year, month - 1, day))
    .replace(/\s?г\.$/, '')
}

/** Telegram's own window for forwarding a link with a text. */
export function telegramShareUrl(link: string, text: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`
}

export interface ShareEnv {
  inTelegram: boolean
  openTelegramLink: (url: string) => void
  /** `navigator.share`, when the browser has it. */
  share?: (data: { text: string; url: string }) => Promise<void>
  copy: (text: string) => Promise<boolean>
}

/** «Поделиться»: inside Telegram its forwarding window, else the system's menu, else the link is copied.
 *  `shared`: Telegram's or the system's window opened; `copied`; `failed`: nothing worked; `cancelled`: the guest
 *  closed the system's menu, which is no error. */
export async function shareInvite(link: string, text: string, env: ShareEnv): Promise<'shared' | 'copied' | 'failed' | 'cancelled'> {
  if (env.inTelegram) {
    env.openTelegramLink(telegramShareUrl(link, text))
    return 'shared'
  }
  if (env.share) {
    try {
      await env.share({ text, url: link })
      return 'shared'
    } catch (error) {
      // A closed menu is the guest's answer; any other failure falls back to copying.
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    }
  }
  return (await env.copy(link)) ? 'copied' : 'failed'
}
