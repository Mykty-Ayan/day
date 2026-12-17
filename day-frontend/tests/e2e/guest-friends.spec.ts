/**
 * «Друзьям» in the guests' Mini App (/me/friends): the code, the progress of the discounts, «Поделиться», and the
 * host's side of it: «Принимать приглашённых» on the site's screen and the bill of a booking that spent the
 * guest's discount. The guest side is the fake Telegram of the cabinet's tests with stubbed /guest-app answers;
 * the host's switch runs against the real server.
 */

import { expect, test, type Browser } from '@playwright/test'
import { test as hostTest } from '../fixtures/e2e-auth'
import { REFERRAL, fakeTelegram, stubGuestApp, type Answers, type Referral } from '../fixtures/guest-cabinet'
import { API_BASE, createTestBooking, createTestPricing, createTestProperty } from '../fixtures/test-data'

const referral = (over: Partial<Referral>): { status: number; body: Referral } => ({ status: 200, body: { ...REFERRAL, ...over } })

async function phone(browser: Browser, baseURL: string | undefined, answers: Answers = {}, telegram: Parameters<typeof fakeTelegram>[1] = {}, path = '/me/friends') {
  const context = await browser.newContext({ baseURL, locale: 'ru-RU', viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await fakeTelegram(page, telegram)
  await stubGuestApp(page, {}, answers)
  await page.goto(path)
  return page
}

const card = (page: import('@playwright/test').Page) => page.getByTestId('friends-card')
const bar = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: /^(Разделы|Бөлімдер|Sections)$/ })

test('the third tab opens «Друзьям»; with nobody come it says what to do, and the code and the link are there', async ({ browser, baseURL }) => {
  const page = await phone(browser, baseURL, {}, {}, '/me')
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await bar(page).getByRole('link', { name: 'Друзьям' }).click()
  await expect(page).toHaveURL(/\/me\/friends$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Друзьям' })).toBeVisible()
  await expect(bar(page).getByRole('link', { name: 'Друзьям' })).toHaveAttribute('aria-current', 'page')
  await expect(bar(page).getByRole('link', { name: 'Брони' })).not.toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('Пригласите друга: ему 10 % на первую бронь в Day, вам — 10 % за каждого, кто приехал.')).toBeVisible()
  await expect(page.getByText('T8N4RW6', { exact: true })).toBeVisible()
  await expect(page.getByText('day.daiynsolutions.com/?promo=T8N4RW6')).toBeVisible()
  await expect(card(page).getByRole('heading')).toHaveText('Пока никто не приехал')
  await expect(card(page)).toContainText('Когда друг приедет, у вас появится скидка 10 %.')
  await expect(page.getByRole('listitem')).toHaveCount(4)
  await expect(page.getByRole('listitem').nth(2)).toHaveText(/На одну бронь — до двух скидок \(20\s%\), но не больше 10\s000\s₸\./)
  await page.context().close()
})

const STATES: [string, Partial<Referral>, string, string[]][] = [
  ['one friend', { friends_came: 1, available: 1, percent: 10, burns_at: '2028-01-06' }, 'Приехал 1 друг. Ваша скидка 10 %', ['Ещё один — будет 20 %.', 'Скидка действует до 6 января 2028']],
  ['two friends', { friends_came: 2, available: 2, percent: 20, burns_at: '2028-01-06' }, 'Приехали 2 друга. Ваша скидка 20 %', ['Ближайшая — до 6 января 2028']],
  ['three friends', { friends_came: 3, available: 3, percent: 20, burns_at: '2028-01-06' }, 'Приехали 3 друга. Ваша скидка 20 %', ['Третья дождётся следующей брони.', 'Ближайшая — до 6 января 2028']],
  ['five friends', { friends_came: 5, available: 5, percent: 20, burns_at: '2028-02-01' }, 'Приехали 5 друзей. Ваша скидка 20 %', ['Остальные дождутся следующих броней.', 'Ближайшая — до 1 февраля 2028']],
  ['all discounts spent or burned', { friends_came: 4, available: 0, percent: 0 }, 'Сейчас скидки нет', ['Друзей приехало: 4. Их скидки потрачены или сгорели.']],
  ['some spent', { friends_came: 3, available: 1, percent: 10, burns_at: '2028-01-06' }, 'Ваша скидка 10 %', ['Друзей приехало: 3. Остальные скидки потрачены или сгорели.', 'Ещё один — будет 20 %.']],
  ['the limit', { friends_came: 11, available: 2, percent: 20, burns_at: '2028-01-06', limit_reached: true }, 'Ваша скидка 20 %', ['Следующий друг скидку вам пока не принесёт, а ему 10 % останутся.']],
]
for (const [name, body, title, lines] of STATES) {
  test(`the card of progress: ${name}`, async ({ browser, baseURL }) => {
    const page = await phone(browser, baseURL, { referral: referral(body) })
    await expect(card(page).getByRole('heading')).toHaveText(title)
    for (const line of lines) await expect(card(page)).toContainText(line)
    await page.context().close()
  })
}

test('«Поделиться» in Telegram opens its forwarding window with the link and a short true text', async ({ browser, baseURL }) => {
  const page = await phone(browser, baseURL, { referral: referral({ friends_came: 1, available: 1, percent: 10, burns_at: '2028-01-06' }) })
  await page.getByRole('button', { name: 'Поделиться' }).click()
  const opened = await page.evaluate(() => (window as unknown as { __opened: string }).__opened)
  const url = new URL(opened)
  expect(url.origin + url.pathname).toBe('https://t.me/share/url')
  expect(url.searchParams.get('url')).toBe('https://day.daiynsolutions.com/?promo=T8N4RW6')
  // Non-breaking spaces keep «10 %» and «10 000 ₸» together on one line.
  expect(url.searchParams.get('text')?.replace(/\s/g, ' ')).toBe('Скидка 10 % на первую бронь в Day, не больше 10 000 ₸.')
  await page.context().close()
})

for (const [label, works] of [['copies the code', true], ['says when the clipboard refuses', false]] as const) {
  test(`the copy button ${label}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, locale: 'ru-RU', viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await fakeTelegram(page)
    await stubGuestApp(page, {})
    await page.addInitScript((ok) => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text: string) => (ok ? void ((window as unknown as { __copied: string }).__copied = text) : Promise.reject(new Error('no'))) },
      })
    }, works)
    await page.goto('/me/friends')
    await page.getByRole('button', { name: 'Скопировать код' }).click()
    if (works) {
      await expect(page.getByRole('status').filter({ hasText: 'Код скопирован' })).toBeVisible()
      expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe('T8N4RW6')
    } else {
      await expect(page.getByRole('alert')).toHaveText('Не получилось скопировать. Нажмите на код или ссылку и скопируйте вручную.')
    }
    await context.close()
  })
}

test('the bot’s button opens the page: /me?go=/me/friends', async ({ browser, baseURL }) => {
  const page = await phone(browser, baseURL, {}, {}, `/me?go=${encodeURIComponent('/me/friends')}`)
  await expect(page).toHaveURL(/\/me\/friends$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Друзьям' })).toBeVisible()
  await page.context().close()
})

for (const [language, tab, title, lead, state] of [
  ['kz', 'Достарға', 'Достарға', 'Досыңызды шақырыңыз', 'Әзірге ешкім келген жоқ'],
  ['en', 'Friends', 'Friends', 'Invite a friend: they get 10 % off', 'Nobody has stayed yet'],
] as const) {
  test(`the page speaks ${language}`, async ({ browser, baseURL }) => {
    const page = await phone(browser, baseURL, { me: { name: 'Айгерим', phone: '+77015550142', language, wants_news: true } }, { saved: language })
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(bar(page).getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText(lead, { exact: false }).first()).toBeVisible()
    await expect(card(page).getByRole('heading')).toHaveText(state)
    await page.context().close()
  })
}

// ---- The host's side ----

hostTest.describe('the host', () => {
  hostTest.use({ viewport: { width: 1280, height: 800 } })

  hostTest('turns «Принимать приглашённых» on with the form’s button, and the form opens with it on again', async ({ page, request }) => {
    const slug = `fr-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    expect((await request.put(`${API_BASE}/site`, { data: { slug, title: 'Munar Apartments' } })).ok()).toBeTruthy()
    expect((await (await request.get(`${API_BASE}/settings`)).json()).accepts_referrals).toBe(false)
    await page.goto('/site')
    const box = page.getByRole('checkbox', { name: /^(Принимать приглашённых|Accept invited guests)/ })
    await expect(box).not.toBeChecked()
    await box.check()
    await page.getByRole('button', { name: /^(Сохранить|Save)$/ }).click()
    await expect(page.getByText(/^(Сайт сохранён|Site saved)/)).toBeVisible()
    expect((await (await request.get(`${API_BASE}/settings`)).json()).accepts_referrals).toBe(true)
    await page.reload()
    await expect(box).toBeChecked()

    await box.uncheck()
    await page.getByRole('button', { name: /^(Сохранить|Save)$/ }).click()
    await expect.poll(async () => (await (await request.get(`${API_BASE}/settings`)).json()).accepts_referrals).toBe(false)
  })

  hostTest('is told which save failed, and the form keeps what was typed', async ({ page, request }) => {
    const slug = `fa-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    expect((await request.put(`${API_BASE}/site`, { data: { slug, title: 'Munar Apartments' } })).ok()).toBeTruthy()
    await page.goto('/site')
    const box = page.getByRole('checkbox', { name: /^(Принимать приглашённых|Accept invited guests)/ })
    await page.locator('#site-tagline').fill('Тихие квартиры у парка')
    await box.check()

    // The setting fails: nothing else is saved, the form says so and everything stays typed.
    await page.route('**/api/v1/settings', (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { detail: 'down' } }) : route.fallback()))
    await page.getByRole('button', { name: /^(Сохранить|Save)$/ }).click()
    await expect(page.getByRole('alert')).toHaveText(/(Настройку «Принимать приглашённых» сохранить не удалось|Could not save “Accept invited guests”)/)
    await expect(box).toBeChecked()
    await expect(page.locator('#site-tagline')).toHaveValue('Тихие квартиры у парка')
    expect((await (await request.get(`${API_BASE}/site`)).json()).tagline).toBeNull()

    // The setting goes through and the site fails: the form says the setting is saved.
    await page.unroute('**/api/v1/settings')
    await page.route('**/api/v1/site', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { detail: 'down' } }) : route.fallback()))
    await page.getByRole('button', { name: /^(Сохранить|Save)$/ }).click()
    await expect(page.getByRole('alert')).toContainText(/(«Принимать приглашённых» уже сохранено|“Accept invited guests” is already saved)/)
    await expect(box).toBeChecked()
    await expect(page.locator('#site-tagline')).toHaveValue('Тихие квартиры у парка')
    expect((await (await request.get(`${API_BASE}/settings`)).json()).accepts_referrals).toBe(true)
  })

  hostTest('reads a booking that spent the guest’s discount: the bill has no code, only «за приглашённых друзей»', async ({ page, request }) => {
    const property = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
    await request.post(`${API_BASE}/properties/${property.id}/status`, { data: { status: 'active' } })
    await request.put(`${API_BASE}/properties/${property.id}/pricing`, { data: createTestPricing() })
    const booking = await (await request.post(`${API_BASE}/bookings`, { data: createTestBooking(property.id) })).json()
    // The server has no way yet to make such a booking from here: its answer carries what the discount leaves.
    await page.route(`**/api/v1/bookings/${booking.id}**`, async (route) => {
      if (route.request().method() !== 'GET' || !new URL(route.request().url()).pathname.endsWith(booking.id)) return route.fallback()
      const real = await route.fetch()
      const json = await real.json()
      return route.fulfill({
        response: real,
        json: { ...json, booking: { ...json.booking, promo_code: null, promo_kind: 'reward', promo_discount: 8800, calculated_price: json.booking.total_price } },
      })
    })
    await page.goto(`/bookings/${booking.id}`)
    await expect(page.getByText(/^(За приглашённых друзей|For invited friends)$/)).toBeVisible()
    // The money card's line and the price row's: both name the discount and take no code.
    await expect(page.getByText(/^(−|-)8[\s,.]?800/).first()).toBeVisible()
    await expect(page.getByText(/LETO|T8N4RW6/)).toHaveCount(0)
  })
})
