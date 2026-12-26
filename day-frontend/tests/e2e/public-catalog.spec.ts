/**
 * Day's common catalogue for guests (/catalog): the flats of every company whose owner
 * said yes, found by city and dates, each leading to the flat's own page.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { createTestBooking, createTestProperty, API_BASE } from '../fixtures/test-data'

const day = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

test('a guest finds a flat in the catalogue by its city and dates, and opens it with the dates picked', async ({ browser, request }) => {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const city = `Тестоград ${stamp}`
  const site = { slug: `cat-${stamp}`, title: `Компания ${stamp}` }
  expect((await request.put(`${API_BASE}/site`, { data: site })).ok()).toBeTruthy()
  const codes: Record<string, string> = {}
  const ids: Record<string, string> = {}
  for (const [name, price] of [[`Студия ${stamp}`, 12000], [`Двушка ${stamp}`, 20000]] as const) {
    const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name }) })).json()
    await request.patch(`${API_BASE}/properties/${id}`, { data: { city } })
    await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${id}/pricing`, {
      data: { base_price: price, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
    })
    codes[name] = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code
    ids[name] = id
  }
  // The studio is taken on the guest's dates.
  const booked = await request.post(`${API_BASE}/bookings`, { data: createTestBooking(ids[`Студия ${stamp}`], { check_in: day(20), check_out: day(22) }) })
  expect(booked.ok(), await booked.text()).toBeTruthy()

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()

  // Without the owner's yes the company's flats are not in the catalogue.
  await page.goto(`/catalog?city=${encodeURIComponent(city)}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  await expect(page.getByRole('link', { name: new RegExp(stamp) })).toHaveCount(0)

  expect((await request.put(`${API_BASE}/site`, { data: { ...site, in_catalog: true } })).ok()).toBeTruthy()
  await page.goto('/catalog')
  await page.getByRole('navigation', { name: 'Город' }).getByRole('link', { name: city }).click()
  const studio = page.getByRole('link', { name: new RegExp(`Студия ${stamp}`) })
  const two = page.getByRole('link', { name: new RegExp(`Двушка ${stamp}`) })
  // Each flat says its price, its city and whose it is.
  await expect(studio).toContainText('12 000 ₸')
  await expect(two).toContainText(city)
  await expect(two).toContainText(site.title)
  await expect(page).toHaveURL(new RegExp(`city=${encodeURIComponent(city).replace(/%20/g, '(%20|\\+)')}`))

  // The guest's dates: only the flat free for them, with the price of the stay; its page opens with them.
  await page.goto(`/catalog?city=${encodeURIComponent(city)}&in=${day(20)}&out=${day(22)}&guests=2`)
  await expect(two).toContainText('40 000 ₸')
  await expect(two).toContainText('Свободна на ваши даты')
  await expect(studio).toHaveCount(0)
  await two.click()
  await expect(page).toHaveURL(new RegExp(`/${site.slug}/${codes[`Двушка ${stamp}`]}\\?in=${day(20)}&out=${day(22)}&guests=2&from=catalog$`))
  await guest.close()
})

test("a booking made on the way catalogue, flat, booking is marked as from the catalogue", async ({ browser, request }) => {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const city = `Каталогоград ${stamp}`
  expect((await request.put(`${API_BASE}/site`, { data: { slug: `src-${stamp}`, title: `Компания ${stamp}`, in_catalog: true } })).ok()).toBeTruthy()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: `Студия ${stamp}` }) })).json()
  await request.patch(`${API_BASE}/properties/${id}`, { data: { city } })
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 12000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(`/catalog?city=${encodeURIComponent(city)}&in=${day(30)}&out=${day(32)}&guests=2`)
  await page.getByRole('link', { name: new RegExp(`Студия ${stamp}`) }).click()
  await expect(page).toHaveURL(/from=catalog/)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Имя').fill('Айгерим')
  const phone = `+7701${String(Date.now()).slice(-7)}`
  await sheet.getByLabel('Номер Kaspi для счёта').fill(phone)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByText('За ночи 24 000 ₸ — до заселения')).toBeVisible()

  const search = phone.slice(-7)
  const fromCatalog = (await (await request.get(`${API_BASE}/bookings`, { params: { source: 'catalog', search } })).json()).items
  expect(fromCatalog).toHaveLength(1)
  expect((await (await request.get(`${API_BASE}/bookings`, { params: { source: 'site', search } })).json()).items).toHaveLength(0)
  await guest.close()
})

test("Day's first page shows a visitor the catalogue and a host the way in; a signed-in user goes to the cabinet", async ({ page, browser }) => {
  const visitor = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const first = await visitor.newPage()
  await first.goto('/')
  await expect(first).toHaveURL(/\/$/)
  await expect(first.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  const host = first.getByRole('region', { name: 'Сдаёте квартиры посуточно?' })
  await expect(host.getByRole('link', { name: 'Подключить квартиры' })).toHaveAttribute('href', '/host')
  // The way in is on the first screen too, for a host whose sign-in ran out.
  await expect(first.getByRole('link', { name: 'Войти' }).first()).toBeInViewport()
  await host.getByRole('link', { name: 'Войти' }).click()
  await expect(first).toHaveURL(/\/login$/)
  await visitor.close()

  // The owner's morning starts where it did: today's check-ins and check-outs.
  await page.goto('/')
  await expect(page).toHaveURL(/\/bookings\/today/)
})

test('the page for hosts lays its parts out by the screen: three a row on a laptop, one on a phone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/host')
  const features = page.getByRole('region', { name: 'Что делает Day' }).getByRole('listitem')
  await expect(features).toHaveCount(6)
  const top = async (n: number) => (await features.nth(n).boundingBox())!.y
  const startY = async () => (await page.getByRole('region', { name: 'Как начать' }).boundingBox())!.y
  const joinY = async () => (await page.getByRole('region', { name: 'Начните с одного объекта' }).boundingBox())!.y
  // A laptop (11 Dec): what Day does three a row; how to start and the call to join side by side.
  await expect.poll(async () => (await top(0)) === (await top(2)) && (await top(3)) > (await top(0))).toBe(true)
  expect(await startY()).toBe(await joinY())
  // A phone: one under another, as before.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => (await top(1)) > (await top(0))).toBe(true)
  expect(await joinY()).toBeGreaterThan(await startY())
})
