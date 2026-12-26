/**
 * The guest's cabinet in the guests' Telegram Mini App: «Брони» (/me) and «Профиль» (/me/profile).
 * The server's part is fixed here (a fake Telegram, stubbed /guest-app answers): the page's own is
 * checked on its own (the server's: tests/test_guest_app_api.py). Every page is opened in a context
 * of its own, as a guest's phone: the e2e fixture's page holds a host's token.
 */

import { expect, test, type Browser } from '@playwright/test'
import { ME, fakeTelegram, stay, stubGuestApp, watchHostRequests, type Answers, type Stay } from '../fixtures/guest-cabinet'

async function open(
  browser: Browser,
  baseURL: string | undefined,
  path: string,
  stays: { current?: Stay[]; upcoming?: Stay[]; past?: Stay[] } = {},
  answers: Answers = {},
  telegram: Parameters<typeof fakeTelegram>[1] = {},
) {
  const context = await browser.newContext({ baseURL, locale: 'ru-RU' })
  const page = await context.newPage()
  await fakeTelegram(page, telegram)
  await stubGuestApp(page, stays, answers)
  await page.goto(path)
  return page
}

const today = () => new Date().toLocaleDateString('sv-SE')

test('the list: now, ahead and the history, each card leads to the booking without a reload', async ({ browser, baseURL }) => {
  const long = 'Просторная двухкомнатная квартира с панорамным видом на горы и парк'
  const page = await open(browser, baseURL, '/me', {
    current: [stay()],
    upcoming: [stay({ code: 'bbbbbbbbbbbbbbbb', title: long, state: 'confirmed', check_in: '2027-01-24T14:00:00', check_out: '2027-01-27T12:00:00', nights: 3, total_price: 84000, left_to_pay: 63000, host: 'Сарыарка Стей Групп' })],
    past: [
      stay({ code: 'cccccccccccccccc', title: 'Студия «Алатау»', state: 'past', check_in: '2026-12-02T14:00:00', check_out: '2026-12-04T12:00:00', nights: 2 }),
      stay({ code: 'dddddddddddddddd', title: 'Лофт на Сатпаева', state: 'past', rental_mode: 'hourly', check_in: '2026-12-09T15:00:00', check_out: '2026-12-09T18:00:00', nights: null, hours: 3 }),
      stay({ code: 'eeeeeeeeeeeeeeee', title: 'Лофт на Сатпаева', state: 'past', rental_mode: 'hourly', check_in: '2026-12-10T22:00:00', check_out: '2026-12-11T01:00:00', nights: null, hours: 3 }),
    ],
  })
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  for (const section of ['Идёт сейчас', 'Предстоящие', 'История']) await expect(page.getByRole('heading', { name: section })).toBeVisible()
  await expect(page.getByText('18–22 января · 4 ночи')).toBeVisible()
  await expect(page.getByText('ЖК «Нурлы Тау» · Алтын Хоум')).toBeVisible()
  await expect(page.getByText('осталось 63 000 ₸')).toBeVisible()
  await expect(page.getByText('Подтверждена')).toBeVisible()
  // An hourly stay says when and for how long, not nights; past midnight it keeps the same form.
  await expect(page.getByText('9 декабря, 15:00–18:00 · 3 часа')).toBeVisible()
  await expect(page.getByText('10 декабря, 22:00–01:00 · 3 часа')).toBeVisible()
  await expect(page.getByText('Прошла')).toHaveCount(3)
  // No address, door code or number reaches the cards.
  await expect(page.getByText(/\+7 701/)).toHaveCount(0)

  await page.evaluate(() => ((window as unknown as { __same: boolean }).__same = true))
  await page.getByRole('link', { name: 'Открыть бронь' }).first().click()
  await expect(page).toHaveURL(/\/g\/abcdefghjkmnpqrs$/)
  // A client-side move: the page was not loaded again.
  expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true)
})

test('an empty list leads to the catalogue', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, '/me')
  await expect(page.getByText('Броней пока нет')).toBeVisible()
  await expect(page.getByText('Брони по вашему номеру появятся здесь.')).toBeVisible()
  await page.getByRole('link', { name: 'Найти квартиру' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('a booking waits for the deposit: until when, or only that it waits; an item without a code has no button', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, '/me', {
    upcoming: [
      stay({ title: '1-комнатная с балконом', state: 'waiting_deposit', pay_until: `${today()}T14:30:00`, total_price: 44000, left_to_pay: 44000 }),
      stay({ code: null, title: 'Без страницы', state: 'waiting_deposit', pay_until: null, total_price: 30000, left_to_pay: 30000 }),
    ],
  })
  await expect(page.getByText('Ждёт залога до 14:30')).toBeVisible()
  await expect(page.getByText('Оплатите залог в Kaspi до 14:30. Без оплаты даты освободятся сами.')).toBeVisible()
  await expect(page.getByText('Ждёт залога', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть бронь' })).toHaveCount(1)
})

test('the number is shared: the sign-in repeats until the bot has it', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(
    browser, baseURL, '/me', { upcoming: [stay()] },
    // The first sign-in and one repeat find no number; the second repeat does.
    { log, session: (n) => (n < 2 ? { status: 404, body: { detail: { code: 'no_phone' } } } : { status: 200, body: { token: 'token-3', me: ME } }) },
  )
  await expect(page.getByRole('heading', { name: 'Поделитесь номером' })).toBeVisible()
  await page.getByRole('button', { name: 'Поделиться номером' }).click()
  await expect(page.getByRole('button', { name: 'Ждём ваш номер…' })).toBeDisabled()
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible({ timeout: 10_000 })
  expect(log.filter((call) => call.path === '/guest-app/session')).toHaveLength(3)
  expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(1)
})

test('a «no» in the popup leaves the screen as it was', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me', {}, { log, session: () => ({ status: 404, body: { detail: { code: 'no_phone' } } }) }, { contact: 'no' })
  await page.getByRole('button', { name: 'Поделиться номером' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(1)
  await expect(page.getByRole('button', { name: 'Поделиться номером' })).toBeEnabled()
  await expect(page.getByText(/Не получилось\?/)).toHaveCount(0)
  expect(log.filter((call) => call.path === '/guest-app/session')).toHaveLength(1)
})

test('an older Telegram has no popup: the chat hint comes at once, with a link to the chat', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, '/me', {}, { session: () => ({ status: 404, body: { detail: { code: 'no_phone' } } }) }, { version: '6.0' })
  await page.getByRole('button', { name: 'Поделиться номером' }).click()
  await expect(page.getByText('Не получилось? Нажмите «Отправить номер» в чате с ботом.')).toBeVisible()
  await page.getByRole('button', { name: 'Открыть чат с ботом' }).click()
  expect(await page.evaluate(() => (window as unknown as { __opened: string }).__opened)).toBe('https://t.me/day_guest_bot?start=g')
})

test('outside Telegram the page points at the bot, and at the catalogue', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me', {}, { log }, { inside: false })
  await expect(page.getByRole('heading', { name: 'Откройте Day в Telegram' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть в Telegram' })).toHaveAttribute('href', 'https://t.me/day_guest_bot?start=g')
  await expect(page.getByRole('link', { name: 'Найти квартиру' })).toBeVisible()
  // Nothing to sign in with: no call to the cabinet's API.
  expect(log).toEqual([])
})

test('outside Telegram, with the bot off, only the catalogue is offered', async ({ browser, baseURL }) => {
  const page = await open(browser, baseURL, '/me/profile', {}, { bot: null }, { inside: false })
  await expect(page.getByRole('heading', { name: 'Откройте Day в Telegram' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Найти квартиру' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть в Telegram' })).toHaveCount(0)
})

test('the profile: the name saves on leaving the field, only when it changed and is not empty', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me/profile', {}, { log })
  const patches = () => log.filter((call) => call.method === 'PATCH').map((call) => call.body)
  const name = page.getByLabel('Имя')
  await expect(name).toHaveValue(ME.name)
  await expect(page.getByText('+7 701 555 01 42')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Номер' })).toHaveCount(0)

  await name.focus()
  await name.blur()
  await name.fill('   ')
  await name.blur()
  // Empty: told under the field, nothing is sent.
  await expect(page.getByRole('alert')).toHaveText('Впишите имя, на которое бронируем.')
  expect(patches()).toEqual([])

  await name.fill('Айгерим')
  await name.blur()
  await expect(page.getByText('Сохранено')).toBeVisible()
  await name.fill('Айдана')
  await name.press('Enter')
  await expect.poll(patches).toEqual([{ name: 'Айгерим' }, { name: 'Айдана' }])
})

test('the language and the news save at once; the page turns to the language', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me/profile', {}, { log, me: { ...ME, wants_news: null } })
  const patches = () => log.filter((call) => call.method === 'PATCH').map((call) => call.body)
  // No answer yet shows the switch off.
  const news = page.getByRole('switch', { name: /Новости и скидки/ })
  await expect(news).toHaveAttribute('aria-checked', 'false')
  await news.click()
  await expect(news).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true')
  await expect.poll(patches).toEqual([{ wants_news: true }, { language: 'en' }])
  // Remembered as the guest pages remember it.
  expect(await page.evaluate(() => localStorage.getItem('guest-language'))).toBe('en')
})

test('a save that fails says so by its field: the switch and the language turn back, a typed name stays and goes again', async ({ browser, baseURL }) => {
  let down = true
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me/profile', {}, { log, patch: (body) => (body.name && !down ? null : { status: 500, body: { detail: 'x' } }) })
  const news = page.getByRole('switch', { name: /Новости и скидки/ })
  await news.click()
  await expect(page.getByRole('alert')).toContainText('Не удалось сохранить')
  await expect(news).toHaveAttribute('aria-checked', 'true')

  await page.getByRole('radio', { name: 'Қазақша' }).click()
  await expect.poll(() => log.filter((call) => call.method === 'PATCH')).toHaveLength(2)
  await expect(page.getByRole('radio', { name: 'Русский' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('radio', { name: 'Қазақша' })).toHaveAttribute('aria-checked', 'false')

  const name = page.getByLabel('Имя')
  await name.fill('Другое имя')
  await name.blur()
  const trouble = page.locator('#guest-name-trouble')
  await expect(trouble).toContainText('Не удалось сохранить')
  await expect(name).toHaveValue('Другое имя')
  down = false
  await trouble.getByRole('button', { name: 'Попробовать снова' }).click()
  await expect(page.getByText('Сохранено')).toBeVisible()
  await expect(trouble).toHaveCount(0)
})

test('a 401 in the middle signs in again once and repeats the request; a second 401 shows the failed load', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await open(browser, baseURL, '/me', {}, {
    log,
    // The first list is refused (the token is old); the repeat, with the new token, is served.
    bookings: (n) => (n === 0 ? { status: 401, body: { detail: 'expired' } } : { status: 200, body: { current: [stay()], upcoming: [], past: [] } }),
  })
  await expect(page.getByText('Студия с видом на горы')).toBeVisible()
  const calls = log.map((call) => `${call.method} ${call.path} ${call.auth}`)
  expect(calls).toEqual([
    'POST /guest-app/session null',
    'GET /guest-app/me Bearer token-0',
    'GET /guest-app/bookings Bearer token-0',
    'POST /guest-app/session null',
    'GET /guest-app/bookings Bearer token-1',
  ])

  const refused = await open(browser, baseURL, '/me', {}, { bookings: () => ({ status: 401, body: { detail: 'expired' } }) })
  await expect(refused.getByText(/Не удалось загрузить страницу/)).toBeVisible()
  await expect(refused.getByRole('button', { name: 'Попробовать снова' })).toBeVisible()
})

test('no request of the cabinet carries a host’s token or goes to the staff Mini App’s sign-in', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  const hostRequests = watchHostRequests(page)
  await fakeTelegram(page, { hostToken: true })
  await stubGuestApp(page, { upcoming: [stay()] })
  await page.goto('/me')
  await expect(page.getByText('Студия с видом на горы')).toBeVisible()
  await page.goto('/me/profile')
  await expect(page.getByLabel('Имя')).toBeVisible()
  expect(hostRequests()).toEqual([])
})
