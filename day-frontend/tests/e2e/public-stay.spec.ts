/**
 * A flat's page for guests: opened by its link in a browser that never signed in,
 * it shows the flat, its free nights and the price of the nights picked, in the
 * guest's language — and nothing of the flat's internal name.
 */

import type { Locator } from '@playwright/test'
import { test, expect, type Page } from '../fixtures/e2e-auth'
import { createTestBooking, createTestProperty, flatPagePath, API_BASE } from '../fixtures/test-data'
import { guestAccount } from '../fixtures/guest-account'

const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return local(d)
}

test('a guest with the link sees the flat, its free nights and what a stay costs', async ({ browser, request }) => {
  const data = createTestProperty({ name: 'Двухкомнатная у парка', rooms: 2 })
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: { ...data, max_guests: 4 } })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 10000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const booked = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(id, { check_in: day(3), check_out: day(4) }),
  })
  expect(booked.ok(), await booked.text()).toBeTruthy()
  // Two nights at least from now on; the one-night booking was made before.
  await request.patch(`${API_BASE}/properties/${id}`, { data: { min_nights: 2 } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  // A browser that never signed in, on a Russian phone.
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  await expect(page).toHaveURL(new RegExp(`/[a-z0-9-]+/${code}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Двухкомнатная у парка')
  await expect(page).toHaveTitle(/^Двухкомнатная у парка · Квартира посуточно.* · Day$/)
  // A tile as the mockup: the number over its word.
  await expect(page.getByRole('listitem').filter({ hasText: 'гостя' })).toContainText('4')
  await expect(page.getByText(data.internal_name)).toHaveCount(0)

  const night = (offset: number) => page.locator(`[data-night="${day(offset)}"]`)
  await expect(night(3)).toBeDisabled()
  // Past the taken night a free day cannot end the stay begun on the 1st: it begins another.
  await night(1).click()
  await night(5).click()
  await expect(page.getByText('Теперь день выезда')).toBeVisible()
  await expect(night(5)).toHaveAttribute('aria-pressed', 'true')
  // One night where the flat takes two at least: no sum, the rule instead.
  await night(6).click()
  await expect(page.getByText('Минимум 2 ночи').last()).toBeVisible()
  await expect(page.getByTestId('stay-total')).toHaveCount(0)
  await night(5).click()
  await night(7).click()
  await expect(page.getByTestId('stay-total')).toHaveText('20 000 ₸')

  // Kazakh on a Russian phone: the count is Kazakh too, not the Russian form.
  await page.getByRole('button', { name: /Язык/ }).click()
  await page.getByRole('radio', { name: 'Қазақша' }).click()
  // The summary of the picked nights, not the quick pick of two nights above the calendar.
  await expect(page.locator('[aria-live="polite"]').getByText('2 түн', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Тіл/ }).click()
  await page.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Free dates' })).toBeVisible()
  // Not in Russian: the flat's own name.
  await expect(page).toHaveTitle('Двухкомнатная у парка · Day')
  await guest.close()
})

test('a quick pick takes the nearest free nights, and the month view shows the same stay', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Быстрый выбор' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  // Tonight and tomorrow are taken: two free nights in a row begin the day after.
  const booked = await request.post(`${API_BASE}/bookings`, { data: createTestBooking(id, { check_in: day(0), check_out: day(2) }) })
  expect(booked.ok(), await booked.text()).toBeTruthy()
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  // Tonight is taken: nothing to take for tonight.
  await expect(page.getByRole('button', { name: 'На сегодня' })).toBeDisabled()
  await page.getByRole('button', { name: 'На 2 ночи' }).click()
  await expect(page.getByRole('button', { name: 'На 2 ночи' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator(`[data-night="${day(2)}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator(`[data-night="${day(4)}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('stay-total')).toHaveText('20 000 ₸')
  await expect(page.getByText('Залог, вернём в течение дня после выезда')).toBeVisible()

  await page.getByRole('radio', { name: 'Месяц' }).click()
  await expect(page.locator(`[data-night="${day(2)}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('stay-total')).toHaveText('20 000 ₸')
  await page.getByRole('button', { name: 'Сбросить даты' }).click()
  await expect(page.getByText('Выберите день заезда')).toBeVisible()
  await expect(page.getByTestId('stay-total')).toHaveCount(0)
  await guest.close()
})

test('the picked nights read as one band, and a week opens the month view', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Ровная полоса' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)

  // Next week, Monday to Thursday: all four days in one row of the strip.
  const monday = 7 - ((new Date().getDay() + 6) % 7)
  await page.locator(`[data-night="${day(monday)}"]`).click()
  await page.locator(`[data-night="${day(monday + 3)}"]`).click()
  const band = async (offset: number) => (await page.locator(`[data-night="${day(offset)}"] [data-band]`).boundingBox())!
  const cell = async (offset: number) => (await page.locator(`[data-night="${day(offset)}"]`).locator('..').boundingBox())!
  // A night inside the stay fills its whole cell, and the next one starts where it ends.
  const [tue, wed, tueCell] = [await band(monday + 1), await band(monday + 2), await cell(monday + 1)]
  expect(Math.abs(tue.width - tueCell.width)).toBeLessThan(1)
  expect(Math.abs(tue.x + tue.width - wed.x)).toBeLessThan(1)

  // Seven nights never fit one row: the months open on the check-in.
  await expect(page.getByRole('radio', { name: 'Неделя' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'На неделю' }).click()
  await expect(page.getByRole('radio', { name: 'Месяц' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator(`[data-night="${day(0)}"]`)).toBeInViewport()
  await expect(page.getByTestId('stay-total')).toHaveText('70 000 ₸')
  await guest.close()
})

test('a guest whose phone speaks Chinese reads the page in Chinese, and can pick German', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Студия для туриста' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'zh-CN', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  await expect(page.getByRole('heading', { name: '可订日期' })).toBeVisible()
  await page.getByRole('button', { name: /语言/ }).click()
  await page.getByRole('radio', { name: 'Deutsch' }).click()
  await expect(page.getByRole('heading', { name: 'Freie Termine' })).toBeVisible()
  await guest.close()

  // Arabic reads right to left: the page turns with it, and back for the next language.
  const arab = await browser.newContext({ locale: 'ar-AE', baseURL: test.info().project.use.baseURL })
  const page2 = await arab.newPage()
  await page2.goto(`${await flatPagePath(request, code)}`)
  await expect(page2.getByRole('heading', { name: 'التواريخ المتاحة' })).toBeVisible()
  await expect(page2.locator('html')).toHaveAttribute('dir', 'rtl')
  await page2.getByRole('button', { name: /اللغة/ }).click()
  await page2.getByRole('radio', { name: '한국어' }).click()
  await expect(page2.getByRole('heading', { name: '예약 가능한 날짜' })).toBeVisible()
  await expect(page2.locator('html')).toHaveAttribute('dir', 'ltr')
  await arab.close()
})

test('a flat let by the night and by the hour shows only the night: hours are the host\'s to sell', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, {
    data: { ...createTestProperty({ name: 'Квартира и так и так' }), rental_mode: 'both' },
  })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: {
      base_price: 25000, hourly_price: 3000, price_3h: 9000, weekend_markup: 0, default_deposit: 10000, hourly_deposit: 7000,
      extra_adult_price: 0, extra_child_price: 0, base_guests: 2,
    },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  const price = page.getByRole('region', { name: 'Цена' })
  await expect(price).toContainText('25 000 ₸')
  await expect(price).toContainText('Залог 10 000 ₸ — вернём в течение дня после выезда')
  // Nothing of the hours: no tariff, no price of an hour, no hourly deposit.
  await expect(page.locator('main')).not.toContainText(/9 000|3 000|7 000|час/)
  await guest.close()
})

test('a wrong link says so instead of asking to sign in', async ({ browser }) => {
  const guest = await browser.newContext({ locale: 'en-US', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto('/nosuchsite/nosuchcode')
  await expect(page).toHaveURL(/\/nosuchsite\/nosuchcode$/)
  await expect(page.getByText('This link does not lead to a flat on sale')).toBeVisible()
  await guest.close()
})

test('a link with another site’s address moves on to the flat’s own, dates kept', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Студия у реки' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string
  await flatPagePath(request, code) // the company has a site

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // The site was renamed after the link was written: the flat's code is the key.
  await page.goto(`/the-old-name/${code}?in=${day(5)}&out=${day(7)}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Студия у реки')
  await expect(page).toHaveURL(new RegExp(`/(?!the-old-name)[a-z0-9-]+/${code}\\?in=${day(5)}&out=${day(7)}$`))
  // The addresses before 9 Dec 2026 are gone: /c/<site> is no site.
  await page.goto('/c/munar')
  await expect(page.getByText('Эта ссылка не ведёт на свободную квартиру')).toBeVisible()
  await guest.close()
})

test('a flat of a company with no site has no page', async ({ browser }) => {
  const guest = await browser.newContext({ locale: 'en-US', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // The flat's address holds its company's: with no site there is none.
  await page.route('**/public/stays/nosite1**', (route) => route.fulfill({ json: { code: 'nosite1', name: 'Studio', company: null } }))
  await page.goto('/anything/nosite1')
  await expect(page.getByText('This link does not lead to a flat on sale')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(0)
  await guest.close()
})

/**
 * The total's text, not its box (a box squeezed narrower than its text lets the text run under the
 * buttons), is apart from each button: left of it, above it or below it. Each button ends within the screen.
 */
async function expectTotalClearOfButtons(page: Page, total: Locator, screenWidth: number) {
  const text = await total.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  })
  // The bar's own way to ask: the page has another one, in words, after the rules.
  for (const control of [page.locator('.z-sticky').getByRole('link', { name: /Спросить|Написать/ }), page.getByRole('button', { name: 'Забронировать' })]) {
    const box = (await control.boundingBox())!
    const apart = text.right <= box.x || text.bottom <= box.y || box.y + box.height <= text.top
    expect(apart, `the total overlaps ${await control.textContent()}`).toBeTruthy()
    expect(box.x + box.width).toBeLessThanOrEqual(screenWidth)
  }
}

test('on a narrow phone the booking bar keeps the whole total clear of its buttons', async ({ browser, request }) => {
  // The bar shows on a company's flat; WhatsApp adds its button next to the step.
  const slug = `bar-${Date.now().toString(36)}`
  const site = await request.put(`${API_BASE}/site`, {
    data: { slug, title: 'Бар', about: null, logo_url: null, cover_url: null, accent_color: null, whatsapp: '+77010000000', instagram: null },
  })
  expect(site.ok(), await site.text()).toBeTruthy()
  const data = createTestProperty({ name: 'Узкий экран' })
  const { id } = await (await request.post(`${API_BASE}/properties`, { data })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 360, height: 740 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  await page.locator(`[data-night="${day(1)}"]`).click()
  await page.locator(`[data-night="${day(3)}"]`).click()
  const total = page.getByTestId('bar-total')
  await expect(total).toHaveText('20 000 ₸')
  // The bar wraps its buttons onto a second line when they do not fit beside the total.
  // The text must not run under them; the button must not leave the screen (the guest could not book).
  await expectTotalClearOfButtons(page, total, 360)
  await guest.close()
})

test('on the narrowest phone a seven-digit total stays readable and the button stays on screen', async ({ browser, request }) => {
  const slug = `bar-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const site = await request.put(`${API_BASE}/site`, {
    data: { slug, title: 'Бар', about: null, logo_url: null, cover_url: null, accent_color: null, whatsapp: '+77010000000', instagram: null },
  })
  expect(site.ok(), await site.text()).toBeTruthy()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Дорогая ${Date.now()}` }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 50000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 320, height: 640 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Thirty nights, the most a page books: 1 500 000 ₸.
  await page.goto(`${await flatPagePath(request, code)}?in=${day(1)}&out=${day(31)}`)
  const total = page.getByTestId('bar-total')
  await expect(total).toHaveText('1 500 000 ₸')
  await expectTotalClearOfButtons(page, total, 320)
  await guest.close()
})

test('on the narrowest phone a long name stays clear of the photos button', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Panoramic Penthouse Apartments' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 320, height: 640 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Two photos, so the page shows the button that opens them.
  await page.route(new RegExp(`/api/v1/public/stays/${code}(\\?|$)`), async (route) => {
    const stay = await (await route.fetch()).json()
    await route.fulfill({ json: { ...stay, photos: ['/favicon.svg', '/favicon.svg'] } })
  })
  await page.goto(`${await flatPagePath(request, code)}`)
  const name = page.getByRole('heading', { level: 1 })
  await expect(name).toHaveText('Panoramic Penthouse Apartments')
  // The text itself, not its box: a word wider than its box runs out of it, under the button.
  const text = await name.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return { right: r.right, top: r.top, bottom: r.bottom }
  })
  const button = (await page.getByRole('button', { name: '2 фото' }).boundingBox())!
  const apart = text.right <= button.x || text.bottom <= button.y || button.y + button.height <= text.top
  expect(apart, 'the name runs under the photos button').toBeTruthy()
  await guest.close()
})

test('more nights than a page books asks the guest to write to the host', async ({ browser, request }) => {
  const slug = `site-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  expect((await request.put(`${API_BASE}/site`, { data: { slug, title: 'Long stay' } })).ok()).toBeTruthy()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Долго ${Date.now()}` }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}?in=${day(5)}&out=${day(40)}`)
  await expect(page.getByText('На сайте — до 30 ночей. Для долгого проживания напишите нам')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Забронировать' })).toHaveCount(0)
})

for (const [screen, viewport] of [['a laptop', { width: 1280, height: 720 }], ['a phone', { width: 375, height: 667 }]] as const) {
  test(`on ${screen} «Выбрать даты» opens the dates, and they lead on to the booking`, async ({ browser, request }) => {
    const slug = `site-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    expect((await request.put(`${API_BASE}/site`, { data: { slug, title: 'Dates' } })).ok()).toBeTruthy()
    const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Даты ${Date.now()}` }) })).json()
    await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${id}/pricing`, {
      data: { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
    })
    const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code
    const guest = await browser.newContext({ locale: 'ru-RU', viewport, baseURL: test.info().project.use.baseURL })
    const page = await guest.newPage()
    await page.goto(`${await flatPagePath(request, code)}`)

    // No dates yet: the step opens them, and waits for both.
    await page.getByRole('button', { name: 'Выбрать даты' }).click()
    const dates = page.getByRole('dialog', { name: 'Выбрать даты' })
    await expect(dates.getByRole('button', { name: 'Продолжить' })).toBeDisabled()
    await dates.locator(`[data-night="${day(1)}"]`).click()
    await expect(dates.getByRole('button', { name: 'Продолжить' })).toBeDisabled()
    await dates.locator(`[data-night="${day(3)}"]`).click()
    await expect(dates.getByTestId('dates-total')).toHaveText('20 000 ₸')
    // Closed without «Продолжить», nothing is picked.
    await page.keyboard.press('Escape')
    await expect(dates).toHaveCount(0)
    await expect(page.getByTestId('bar-total')).toHaveCount(0)

    await page.getByRole('button', { name: 'Выбрать даты' }).click()
    await dates.locator(`[data-night="${day(1)}"]`).click()
    await dates.locator(`[data-night="${day(3)}"]`).click()
    await dates.getByRole('button', { name: 'Продолжить' }).click()
    const booking = page.getByRole('dialog', { name: 'Бронь' })
    await expect(booking.getByTestId('sheet-total')).toHaveText('20 000 ₸')

    // Other dates from the booking: the name typed stays.
    await booking.getByRole('textbox', { name: 'Имя' }).fill('Айгерим')
    await booking.getByRole('button', { name: 'Изменить даты' }).click()
    await dates.locator(`[data-night="${day(2)}"]`).click()
    await dates.locator(`[data-night="${day(5)}"]`).click()
    await dates.getByRole('button', { name: 'Продолжить' }).click()
    await expect(booking.getByTestId('sheet-total')).toHaveText('30 000 ₸')
    await expect(booking.getByRole('textbox', { name: 'Имя' })).toHaveValue('Айгерим')
    // The page behind has the same dates.
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('bar-total')).toHaveText('30 000 ₸')
    await guest.close()
  })
}

test('the booking panel shows what the booking will cost, extra guests included', async ({ browser, request }) => {
  const slug = `site-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  expect((await request.put(`${API_BASE}/site`, { data: { slug, title: 'Extra guests' } })).ok()).toBeTruthy()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Гости ${Date.now()}` }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.patch(`${API_BASE}/properties/${id}`, { data: { max_guests: 4 } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 20000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 3000, extra_child_price: 0, base_guests: 2 },
  })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Opened from the company's search: two nights, four guests.
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}&guests=4`)
  // The price card says it before the guest opens the booking.
  await expect(page.getByText(/^до 2 гостей\. За каждого следующего — ещё 3\s000\s₸ за ночь$/)).toBeVisible()
  // The bar says the booking's own price from the start: two guests over the base, 3 000 a night each, for two nights.
  await expect(page.getByTestId('bar-total')).toHaveText('52 000 ₸')
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('52 000 ₸')
  await expect(sheet.getByText('Доплата за гостей')).toBeVisible()
  // Fewer guests: the extra goes. One tap at a time, each priced: a second tap on the heels of
  // the first was lost on a loaded WebKit, and the sheet rightly showed three guests.
  await sheet.getByRole('button', { name: /Меньше|Fewer/ }).click()
  await expect(sheet.getByTestId('sheet-total')).toHaveText('46 000 ₸')
  await sheet.getByRole('button', { name: /Меньше|Fewer/ }).click()
  await expect(sheet.getByTestId('sheet-total')).toHaveText('40 000 ₸')
  await expect(sheet.getByText('Доплата за гостей')).toHaveCount(0)
  await guest.close()
})

test('short house rules show one by one, as the mockup', async ({ browser, request }) => {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Правила ${Date.now()}` }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.patch(`${API_BASE}/properties/${id}`, { data: { house_rules: 'Не курить. Тишина после 23:00.' } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}`)
  const rules = page.getByRole('list', { name: 'Правила дома' })
  await expect(rules.getByRole('listitem')).toHaveText(['Не курить', 'Тишина после 23:00'])
  await guest.close()
})

/** A flat of 20 000 a night (or `night`) with no deposit on a company with its site, and a host's promo code
 *  of 6 000 off a booking, named afresh: the tests share one company, and its codes. */
async function flatWithCode(request: Parameters<typeof flatPagePath>[0], night = 20000) {
  expect((await request.put(`${API_BASE}/site`, { data: { slug: `promo-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: 'Промо', whatsapp: '+77010000000' } })).ok()).toBeTruthy()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Промо ${Date.now()}` }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: night, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const promo = `LETO${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`
  const made = await request.post(`${API_BASE}/promo-codes`, { data: { code: promo, discount_fixed: '6000' } })
  expect(made.ok(), await made.text()).toBeTruthy()
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string
  return { code, promo }
}

const kaspiPhone = () => `+7701${String(Date.now()).slice(-7)}`

test('a guest who comes with a promo code sees the price with it and books at that price', async ({ browser, request }) => {
  const { code, promo } = await flatWithCode(request)
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 375, height: 812 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Three nights, 60 000; the code in the guest's own letter case.
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(13)}&promo=${promo.toLowerCase()}`)
  await expect(page.getByTestId('bar-total')).toHaveText('54 000 ₸')
  await expect(page.getByTestId('bar-promo')).toContainText(`60 000 ₸ · промокод ${promo}`)

  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('54 000 ₸')
  await expect(sheet.getByTestId('sheet-promo')).toContainText(`Промокод ${promo}`)
  await expect(sheet.getByTestId('sheet-promo')).toContainText('−6 000 ₸')
  // The code's discount is said once, as the code's.
  await expect(sheet.getByText('Скидка', { exact: true })).toHaveCount(0)
  await sheet.getByLabel('Имя').fill('Айгерим')
  const phone = kaspiPhone()
  await sheet.getByLabel('Номер Kaspi для счёта').fill(phone)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByText('За ночи 54 000 ₸ — до заселения')).toBeVisible()

  const made = (await (await request.get(`${API_BASE}/bookings`, { params: { source: 'site', search: phone.slice(-7) } })).json()).items
  expect(made.map((b: { promo_code: string; total_price: number }) => [b.promo_code, Number(b.total_price)])).toEqual([[promo, 54000]])
  await guest.close()
})

/** A flat whose host accepts invited guests, and a guest's personal code with the guest's number. */
async function flatForFriends(request: Parameters<typeof flatPagePath>[0]) {
  const { code } = await flatWithCode(request)
  expect((await request.patch(`${API_BASE}/settings`, { data: { accepts_referrals: true } })).ok()).toBeTruthy()
  const inviter = kaspiPhone()
  return { code, friendCode: guestAccount(inviter), inviter }
}

test('a link with a friend’s code shows the discount for a first booking in Day, and the host reads an invitation', async ({ browser, request, page: host }) => {
  const { code, friendCode } = await flatForFriends(request)
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Three nights, 60 000: 10 % off.
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(13)}&promo=${friendCode.toLowerCase()}`)
  await expect(page.getByTestId('bar-total')).toHaveText('54 000 ₸')
  await expect(page.getByTestId('bar-promo')).toContainText(`60 000 ₸ · код друга ${friendCode}`)

  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  const line = sheet.getByTestId('sheet-promo')
  await expect(line).toContainText(`Код друга ${friendCode}`)
  await expect(line).toContainText('для первой брони в Day')
  await expect(line).toContainText('−6 000 ₸')
  await sheet.getByLabel('Имя').fill('Бек')
  const phone = `+7702${String(Date.now()).slice(-7)}`
  await sheet.getByLabel('Номер Kaspi для счёта').fill(phone)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByText('За ночи 54 000 ₸ — до заселения')).toBeVisible()
  await guest.close()

  const [made] = (await (await request.get(`${API_BASE}/bookings`, { params: { source: 'site', search: phone.slice(-7) } })).json()).items
  expect([made.promo_code, made.promo_kind, Number(made.total_price)]).toEqual([friendCode, 'friend', 54000])
  await host.goto(`/bookings/${made.id}`)
  await expect(host.getByText('By invitation', { exact: true }).first().locator('..')).toContainText('−6,000')
  await expect(host.getByText(friendCode)).toHaveCount(0)
})

test('a friend’s code on a number that has booked in Day is refused with the rule, and the code stays to be removed', async ({ browser, request }) => {
  const { code, friendCode, inviter } = await flatForFriends(request)
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}&promo=${friendCode}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('36 000 ₸')
  await sheet.getByLabel('Имя').fill('Бек')
  // The inviter's own number: the server answers as for a code that does not exist.
  await sheet.getByLabel('Номер Kaspi для счёта').fill(inviter)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(sheet.getByRole('alert')).toHaveText(
    'Код друга действует только на первую бронь в Day. Уберите код, чтобы забронировать без скидки.',
  )
  await expect(sheet.getByTestId('sheet-promo')).toContainText(`Код друга ${friendCode}`)

  await sheet.getByRole('button', { name: 'Убрать промокод' }).click()
  await expect(sheet.getByTestId('sheet-total')).toHaveText('40 000 ₸')
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await guest.close()
})

test('a friend’s code at a host that does not accept invited guests is refused with the same sentence as any unknown code', async ({ browser, request }) => {
  const { code } = await flatWithCode(request)
  expect((await request.patch(`${API_BASE}/settings`, { data: { accepts_referrals: false } })).ok()).toBeTruthy()
  const friendCode = guestAccount(kaspiPhone())
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}&promo=${friendCode}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('alert')).toHaveText('Этот код здесь не действует. Проверьте, как он написан. Код друга принимают не везде.')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('40 000 ₸')
  await guest.close()
})

test('a wrong promo code is refused with the reason, and the full price stays', async ({ browser, request }) => {
  const { code } = await flatWithCode(request)
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}`)
  await expect(page.getByTestId('bar-total')).toHaveText('40 000 ₸')
  await expect(page.getByTestId('bar-promo')).toHaveCount(0)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Есть промокод?' }).click()
  await sheet.getByLabel('Промокод', { exact: true }).fill('NOSUCHCODE')
  await sheet.getByRole('button', { name: 'Применить' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Этот код здесь не действует. Проверьте, как он написан. Код друга принимают не везде.')
  await expect(sheet.getByLabel('Промокод', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('40 000 ₸')
  await expect(sheet.getByTestId('sheet-promo')).toHaveCount(0)
  await guest.close()
})

test('pressing book with a code typed and not applied asks its price first and books nothing', async ({ browser, request }) => {
  const { code, promo } = await flatWithCode(request)
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  const booked: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/book')) booked.push(r.url())
  })
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill(kaspiPhone())
  await sheet.getByRole('button', { name: 'Есть промокод?' }).click()
  await sheet.getByLabel('Промокод', { exact: true }).fill(promo.toLowerCase())
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  // The new price, and still the sheet: the guest decides at the price shown.
  await expect(sheet.getByTestId('sheet-total')).toHaveText('34 000 ₸')
  await expect(sheet.getByTestId('sheet-promo')).toContainText(`Промокод ${promo}`)
  expect(booked).toEqual([])
  await expect(sheet).toBeVisible()
  await guest.close()
})

test('a price with the code that does not come books nothing at the full price in silence', async ({ browser, request }) => {
  const { code, promo } = await flatWithCode(request)
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  const booked: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/book')) booked.push(r.url())
  })
  await page.route(/\/quote\?.*promo=/, (route) => route.abort())
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}&promo=${promo}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('alert')).toHaveText('Не получилось проверить промокод. Проверьте связь и попробуйте ещё раз.')
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill(kaspiPhone())

  // The network is back: the next tap asks the price again, and the guest sees it before booking.
  await page.unroute(/\/quote\?.*promo=/)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(sheet.getByTestId('sheet-total')).toHaveText('34 000 ₸')
  expect(booked).toEqual([])
  await guest.close()
})

test('a code used up while the guest was typing comes off with the reason and the new price', async ({ browser, request }) => {
  const { code, promo } = await flatWithCode(request)
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.route('**/book', (route) =>
    route.fulfill({ status: 422, json: { detail: { code: 'promo_refused', reason: 'unavailable', message: '' } } }),
  )
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}&promo=${promo}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('34 000 ₸')
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill(kaspiPhone())
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(sheet.getByRole('alert')).toHaveText(
    'Этот промокод больше не действует. Без промокода за ночи — 40 000 ₸. Чтобы забронировать по этой цене, нажмите ещё раз.',
  )
  await expect(sheet.getByTestId('sheet-total')).toHaveText('40 000 ₸')
  await expect(sheet.getByLabel('Имя')).toHaveValue('Айгерим')
  await guest.close()
})

test('on the narrowest phone the price with a code keeps a seven-digit total clear of the button', async ({ browser, request }) => {
  const { code, promo } = await flatWithCode(request, 50000)
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 320, height: 640 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  // Thirty nights, 1 500 000 ₸, less the code's 6 000.
  await page.goto(`${await flatPagePath(request, code)}?in=${day(1)}&out=${day(31)}&promo=${promo}`)
  const total = page.getByTestId('bar-total')
  await expect(total).toHaveText('1 494 000 ₸')
  await expect(page.getByTestId('bar-promo')).toContainText('1 500 000 ₸')
  await expectTotalClearOfButtons(page, total, 320)
  await expectTotalClearOfButtons(page, page.getByTestId('bar-promo'), 320)
  await guest.close()
})

/** A service of the company, named afresh: the tests share one company, and see each other's services. */
async function serviceOf(request: Parameters<typeof flatPagePath>[0], data: Record<string, unknown>) {
  const made = await request.post(`${API_BASE}/inventory/products`, { data: { kind: 'service', price: 5000, ...data } })
  expect(made.ok(), await made.text()).toBeTruthy()
  return (await made.json()) as { id: string; name: string }
}

/** What each booking from the page sent. */
function bookings(page: Page): { services?: string[] }[] {
  const sent: { services?: string[] }[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/book')) sent.push(r.postDataJSON())
  })
  return sent
}

test('a guest ticks a service in the booking sheet, and the booking orders it apart from the nights', async ({ browser, request }) => {
  const { code } = await flatWithCode(request)
  const projector = await serviceOf(request, { name: `Проектор ${Date.now()}`, per_night: true, description: 'Устройте киновечер, не выходя из квартиры.' })
  const guest = await browser.newContext({ locale: 'ru-RU', viewport: { width: 375, height: 812 }, baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  const sent = bookings(page)
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(13)}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  const row = sheet.getByRole('group', { name: 'Услуги' }).locator('label', { hasText: projector.name })
  await expect(row).toContainText('5 000 ₸ за ночь · 15 000 ₸ за 3 ночи')
  // What it is, in the host's words: a guest picks here, before any booking page.
  await expect(row).toContainText('Устройте киновечер, не выходя из квартиры.')
  // The whole row is the tick, a finger high at least.
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await row.click()
  await expect(sheet.getByRole('checkbox', { name: new RegExp(projector.name) })).toBeChecked()
  await expect(sheet.getByTestId('sheet-services')).toHaveText('15 000 ₸')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('60 000 ₸')
  await expect(sheet.getByText('Услуги не входят в цену ночей: мы подтвердим их и напишем, как оплатить.')).toBeVisible()
  // A sheet taller than the screen scrolls; its one button keeps a finger's height.
  await page.setViewportSize({ width: 375, height: 560 })
  expect((await sheet.getByRole('button', { name: 'Забронировать' }).boundingBox())!.height).toBe(48)
  await page.setViewportSize({ width: 375, height: 812 })
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill(kaspiPhone())
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByText('За ночи 60 000 ₸ — до заселения')).toBeVisible()
  await expect(page.getByTestId('held-services')).toContainText('Услуги: 15 000 ₸')
  // The heading ends with the time the dates are held until: the language button does not cover it.
  const button = (await page.getByRole('button', { name: /Язык/ }).boundingBox())!
  expect((await page.getByRole('heading', { level: 1 }).boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height)
  // And it is readable: the page has no photo under it, so the button is the plain one (dark on white), not the glass one.
  await expect(page.getByRole('button', { name: /Язык/ })).toHaveCSS('color', 'rgb(17, 17, 20)')

  expect(sent.map((b) => b.services)).toEqual([[projector.id]])
  const orders: { total: number; items: { label: string }[] }[] = await (await request.get(`${API_BASE}/guest-orders`)).json()
  const ordered = orders.filter((o) => o.items.some((i) => i.label.startsWith(projector.name)))
  expect(ordered.map((o) => Number(o.total))).toEqual([15000])
  await guest.close()
})

test('a service taken while the guest typed leaves the list, and the second press books without it', async ({ browser, request }) => {
  const { code } = await flatWithCode(request)
  const decor = await serviceOf(request, { name: `Оформление ${Date.now()}`, price: 10000 })
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  const sent = bookings(page)
  await page.route(
    '**/book',
    (route) => route.fulfill({ status: 409, json: { detail: { code: 'service_unavailable', reason: 'taken', product_id: decor.id, message: '' } } }),
    { times: 1 },
  )
  await page.goto(`${await flatPagePath(request, code)}?in=${day(10)}&out=${day(12)}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('label', { hasText: decor.name })).toContainText('10 000 ₸ за раз')
  await sheet.getByRole('checkbox', { name: new RegExp(decor.name) }).check()
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill(kaspiPhone())
  await sheet.getByRole('button', { name: 'Забронировать' }).click()

  // Nothing booked: the sheet stays with what was typed, says which service and why, and waits for the guest.
  await expect(sheet.getByRole('alert')).toHaveText(
    `${decor.name} уже заняли на ваши даты, услугу убрали из списка. Чтобы забронировать без неё, нажмите ещё раз.`,
  )
  await expect(sheet.getByRole('checkbox', { name: new RegExp(decor.name) })).toHaveCount(0)
  await expect(sheet.getByTestId('sheet-services')).toHaveCount(0)
  await expect(sheet.getByLabel('Имя')).toHaveValue('Айгерим')
  expect(sent.map((b) => b.services)).toEqual([[decor.id]])

  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByText('За ночи 40 000 ₸ — до заселения')).toBeVisible()
  await expect(page.getByTestId('held-services')).toHaveCount(0)
  expect(sent.map((b) => b.services)).toEqual([[decor.id], []])
  await guest.close()
})
