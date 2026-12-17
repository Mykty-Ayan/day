/**
 * The guests' «Друзьям» page without a screen: what the card says for each state of the discounts, the Russian
 * forms of «приехали N друзей», the date, and how «Поделиться» passes the invitation on.
 */

import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import i18next from 'i18next'
import { burnDate, friendsCard, shareInvite, telegramShareUrl, type ShareEnv } from '../../src/lib/referral'

const state = (came: number, available: number, over: Partial<Parameters<typeof friendsCard>[0]> = {}) =>
  friendsCard({ friends_came: came, available, percent: Math.min(available, 2) * 10, burns_at: available ? '2028-01-06' : null, limit_reached: false, ...over })

test('nobody came: two empty circles and what to do', () => {
  const card = state(0, 0)
  expect(card.pips).toEqual([{ kind: 'off' }, { kind: 'off' }])
  expect(card.title.key).toBe('friendsNone')
  expect(card.notes).toEqual([{ key: 'friendsNoneHint' }])
  expect(card.until).toBeNull()
})

test('one friend came: 10 %, one more makes 20 %, and the date of the discount', () => {
  const card = state(1, 1)
  expect(card.pips).toEqual([{ kind: 'on' }, { kind: 'next', label: '20 %' }])
  expect(card.title).toEqual({ key: 'friendsCame', params: { count: 1, percent: 10 } })
  expect(card.notes).toEqual([{ key: 'friendsOneMore' }])
  expect(card.until).toEqual({ key: 'friendsUntil', date: '2028-01-06' })
})

test('two friends came: 20 %, no hint, the nearest date', () => {
  const card = state(2, 2)
  expect(card.pips).toEqual([{ kind: 'on' }, { kind: 'on' }])
  expect(card.title).toEqual({ key: 'friendsCame', params: { count: 2, percent: 20 } })
  expect(card.notes).toEqual([])
  expect(card.until?.key).toBe('friendsUntilNearest')
})

test('three friends came: 20 %, the third waits for the next booking', () => {
  const card = state(3, 3)
  expect(card.pips).toEqual([{ kind: 'on' }, { kind: 'on' }, { kind: 'more', label: '+1' }])
  expect(card.title).toEqual({ key: 'friendsCame', params: { count: 3, percent: 20 } })
  expect(card.notes).toEqual([{ key: 'friendsThirdWaits' }])
})

test('five friends came: the rest wait for the next bookings', () => {
  const card = state(5, 5)
  expect(card.pips[2]).toEqual({ kind: 'more', label: '+3' })
  expect(card.notes).toEqual([{ key: 'friendsRestWait' }])
})

test('friends came but every discount was spent or burned out: no discount now, and it says why', () => {
  const card = state(4, 0)
  expect(card.pips).toEqual([{ kind: 'off' }, { kind: 'off' }])
  expect(card.title.key).toBe('friendsSpent')
  expect(card.notes).toEqual([{ key: 'friendsSpentHint', params: { count: 4 } }])
  expect(card.until).toBeNull()
})

test('some discounts spent: the title follows what is available, not how many came', () => {
  const one = state(3, 1)
  expect(one.title).toEqual({ key: 'friendsKept', params: { percent: 10 } })
  expect(one.notes).toEqual([{ key: 'friendsKeptHint', params: { count: 3 } }, { key: 'friendsOneMore' }])
  expect(one.pips[0]).toEqual({ kind: 'on' })
  const two = state(5, 2)
  expect(two.title).toEqual({ key: 'friendsKept', params: { percent: 20 } })
  expect(two.notes).toEqual([{ key: 'friendsKeptHint', params: { count: 5 } }])
})

test('the limit is told on top of any state', () => {
  expect(state(10, 2, { limit_reached: true }).limit).toBe(true)
  expect(state(1, 1).limit).toBe(false)
})

test('the title bends «друг» in Russian, and the kinds of the guests’ languages resolve', async () => {
  const resource = (lang: string) => JSON.parse(readFileSync(new URL(`../../src/locales/${lang}/translation.json`, import.meta.url), 'utf8'))
  const ru = i18next.createInstance()
  await ru.init({ lng: 'ru', resources: { ru: { translation: resource('ru') } } })
  const say = (count: number) => ru.t('guestMe.friendsCame', { count, percent: 20 }).replace(' ', ' ')
  expect([1, 2, 5, 11, 21, 22, 25].map(say)).toEqual([
    'Приехал 1 друг. Ваша скидка 20 %',
    'Приехали 2 друга. Ваша скидка 20 %',
    'Приехали 5 друзей. Ваша скидка 20 %',
    'Приехали 11 друзей. Ваша скидка 20 %',
    'Приехал 21 друг. Ваша скидка 20 %',
    'Приехали 22 друга. Ваша скидка 20 %',
    'Приехали 25 друзей. Ваша скидка 20 %',
  ])
  const en = i18next.createInstance()
  await en.init({ lng: 'en', resources: { en: { translation: resource('en') } } })
  expect([1, 3].map((count) => en.t('guestMe.friendsCame', { count, percent: 10 }))).toEqual([
    '1 friend stayed. Your discount is 10 %',
    '3 friends stayed. Your discount is 10 %',
  ])
})

test('the date a discount burns: day, month and year, with no Russian «г.»', () => {
  expect(burnDate('2028-01-06', 'ru-RU')).toBe('6 января 2028')
  expect(burnDate('2028-12-31', 'en-US')).toBe('December 31, 2028')
})

const LINK = 'https://day.daiynsolutions.com/?promo=T8N4RW6'
const TEXT = 'Скидка 10 % на первую бронь в Day, не больше 10 000 ₸.'

function env(over: Partial<ShareEnv> = {}) {
  const calls: string[] = []
  const base: ShareEnv = {
    inTelegram: false,
    openTelegramLink: (url) => void calls.push(`telegram ${url}`),
    copy: async (text) => (calls.push(`copy ${text}`), true),
    ...over,
  }
  return { env: base, calls }
}

test('inside Telegram «Поделиться» opens its forwarding window with the link and the text', async () => {
  const { env: e, calls } = env({ inTelegram: true, share: async () => void calls.push('share') })
  expect(await shareInvite(LINK, TEXT, e)).toBe('shared')
  expect(calls).toEqual([`telegram https://t.me/share/url?url=${encodeURIComponent(LINK)}&text=${encodeURIComponent(TEXT)}`])
  expect(telegramShareUrl(LINK, TEXT)).toBe(calls[0].replace('telegram ', ''))
})

test('outside Telegram the system’s menu gets the link and the text', async () => {
  let given: unknown
  const { env: e, calls } = env({ share: async (data) => void (given = data) })
  expect(await shareInvite(LINK, TEXT, e)).toBe('shared')
  expect(given).toEqual({ text: TEXT, url: LINK })
  expect(calls).toEqual([])
})

test('a browser with no menu copies the link', async () => {
  const { env: e, calls } = env()
  expect(await shareInvite(LINK, TEXT, e)).toBe('copied')
  expect(calls).toEqual([`copy ${LINK}`])
})

test('a closed menu is no error and copies nothing; a menu that breaks falls back to copying', async () => {
  const closed = env({ share: async () => Promise.reject(new DOMException('closed', 'AbortError')) })
  expect(await shareInvite(LINK, TEXT, closed.env)).toBe('cancelled')
  expect(closed.calls).toEqual([])
  const broken = env({ share: async () => Promise.reject(new DOMException('no', 'NotAllowedError')) })
  expect(await shareInvite(LINK, TEXT, broken.env)).toBe('copied')
})

test('a clipboard that refuses is said', async () => {
  const { env: e } = env({ copy: async () => false })
  expect(await shareInvite(LINK, TEXT, e)).toBe('failed')
})
