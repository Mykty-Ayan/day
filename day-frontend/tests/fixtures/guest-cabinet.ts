/** The guests' cabinet (/me) outside Telegram and without a server: a stub `window.Telegram` of the
 *  guests' bot and the /guest-app answers fixed by the test. Open it in `browser.newContext`: a page
 *  of the e2e fixture holds a host's token, which the cabinet must never send. */

import type { Page, Request } from '@playwright/test'

export interface Stay {
  code: string | null
  title: string
  complex_name: string | null
  photo_url: string | null
  check_in: string
  check_out: string
  rental_mode: string
  nights: number | null
  hours: number | null
  state: 'waiting_deposit' | 'confirmed' | 'paid' | 'past'
  pay_until: string | null
  total_price: number
  left_to_pay: number
  host: string
  host_slug: string | null
}

export const ME: { name: string; phone: string; language: string; wants_news: boolean | null } = {
  name: 'Айгерим Сейтказиева',
  phone: '+77015550142',
  language: 'ru',
  wants_news: true,
}

export function stay(over: Partial<Stay> = {}): Stay {
  return {
    code: 'abcdefghjkmnpqrs',
    title: 'Студия с видом на горы',
    complex_name: 'ЖК «Нурлы Тау»',
    photo_url: null,
    check_in: '2027-01-18T14:00:00',
    check_out: '2027-01-22T12:00:00',
    rental_mode: 'daily',
    nights: 4,
    hours: null,
    state: 'paid',
    pay_until: null,
    total_price: 60000,
    left_to_pay: 0,
    host: 'Алтын Хоум',
    host_slug: 'altyn',
    ...over,
  }
}

export interface Referral {
  code: string
  link: string
  friends_came: number
  available: number
  percent: number
  burns_at: string | null
  limit_reached: boolean
}

/** «Друзьям» with nobody come yet, as the server answers a guest who has just got a code. */
export const REFERRAL: Referral = {
  code: 'T8N4RW6',
  link: 'https://day.daiynsolutions.com/?promo=T8N4RW6',
  friends_came: 0,
  available: 0,
  percent: 0,
  burns_at: null,
  limit_reached: false,
}

export interface Answers {
  /** The answer to GET /guest-app/referral (from the first call). */
  referral?: { status: number; body: unknown }
  /** The answer to the n-th sign-in (from 0). */
  session?: (n: number) => { status: number; body: unknown }
  bookings?: (n: number, token: string) => { status: number; body: unknown }
  patch?: (body: Record<string, unknown>) => { status: number; body: unknown } | null
  me?: typeof ME
  bot?: string | null
  /** Every call to /guest-app and what it carried. */
  log?: { method: string; path: string; auth: string | null; body: unknown }[]
}

/** Which Telegram the page runs in: none (`inside` false), one that shares the number (`contact`), one that refuses,
 *  one older than the number popup (`version` below 6.9). */
export async function fakeTelegram(
  page: Page,
  opts: { inside?: boolean; version?: string; contact?: 'yes' | 'no'; hostToken?: boolean; saved?: string | null; telegramLanguage?: string } = {},
) {
  await page.route('https://telegram.org/js/**', (route) => route.fulfill({ body: '', contentType: 'text/javascript' }))
  await page.addInitScript(
    ({ inside, version, contact, hostToken, saved, telegramLanguage }) => {
      // The language the guest picked before: ru unless the test wants none.
      if (saved) localStorage.setItem('guest-language', saved)
      // A host's token left in this browser: the cabinet must never send it.
      if (hostToken) localStorage.setItem('access_token', 'HOST-TOKEN')
      if (!inside) return
      const state = window as unknown as { __asked: number; __back: (() => void) | null; __backShown: boolean }
      state.__asked = 0
      state.__back = null
      state.__backShown = false
      const at = (v: string) => Number(version) >= Number(v)
      window.Telegram = {
        WebApp: {
          initData: 'query_id=e2e&hash=e2e',
          initDataUnsafe: { user: { id: 1, ...(telegramLanguage ? { language_code: telegramLanguage } : {}) } },
          colorScheme: 'light',
          themeParams: {},
          version,
          ready: () => {},
          expand: () => {},
          close: () => {},
          isVersionAtLeast: at,
          // Telegram's Back button: a test presses it with `window.__back()` and reads `window.__backShown`.
          BackButton: {
            show: () => (state.__backShown = true),
            hide: () => (state.__backShown = false),
            onClick: (callback: () => void) => (state.__back = callback),
            offClick: () => (state.__back = null),
          },
          openTelegramLink: (url: string) => ((window as unknown as { __opened: string }).__opened = url),
          ...(at('6.9') ? { requestContact: (done: (shared: boolean) => void) => (state.__asked++, done(contact === 'yes')) } : {}),
        },
      }
    },
    {
      inside: opts.inside ?? true,
      version: opts.version ?? '8.0',
      contact: opts.contact ?? 'yes',
      hostToken: opts.hostToken ?? false,
      saved: opts.saved === undefined ? 'ru' : opts.saved,
      telegramLanguage: opts.telegramLanguage ?? '',
    },
  )
}

/** The cabinet's API: the stays `stays` (one answer for every call), the rest as `answers` say. */
export async function stubGuestApp(page: Page, stays: { current?: Stay[]; upcoming?: Stay[]; past?: Stay[] }, answers: Answers = {}) {
  let signIns = 0
  let lists = 0
  await page.route('**/api/v1/public/config', (route) => route.fulfill({ json: { guest_bot: answers.bot === undefined ? 'day_guest_bot' : answers.bot } }))
  await page.route('**/api/v1/guest-app/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/v1', '')
    const body = request.postDataJSON?.() ?? null
    answers.log?.push({ method: request.method(), path, auth: request.headers().authorization ?? null, body })
    const reply = (status: number, json: unknown) => route.fulfill({ status, json })
    if (path === '/guest-app/session') {
      const n = signIns++
      const answer = answers.session?.(n) ?? { status: 200, body: { token: `token-${n}`, me: answers.me ?? ME } }
      return reply(answer.status, answer.body)
    }
    if (path === '/guest-app/bookings') {
      const answer = answers.bookings?.(lists++, (request.headers().authorization ?? '').replace('Bearer ', ''))
      return answer ? reply(answer.status, answer.body) : reply(200, { current: [], upcoming: [], past: [], ...stays })
    }
    if (path === '/guest-app/referral') {
      const answer = answers.referral ?? { status: 200, body: REFERRAL }
      return reply(answer.status, answer.body)
    }
    if (request.method() === 'PATCH') {
      const answer = answers.patch?.(body) ?? { status: 200, body: { ...(answers.me ?? ME), ...body } }
      return reply(answer.status, answer.body)
    }
    return reply(200, answers.me ?? ME)
  })
  // The booking's own page, which a card opens: not this file's business.
  await page.route('**/api/v1/public/guest/**', (route) => route.fulfill({ status: 404, json: { detail: 'Not found' } }))
}

/** Every request of the page that is the host's: a host's token, or the staff Mini App's sign-in. */
export function watchHostRequests(page: Page): () => string[] {
  const found: string[] = []
  page.on('request', (request: Request) => {
    const headers = request.headers()
    if (JSON.stringify(headers).includes('HOST-TOKEN')) found.push(`token to ${request.url()}`)
    if (request.url().includes('/auth/telegram-miniapp')) found.push(`staff sign-in ${request.url()}`)
  })
  return () => found
}
