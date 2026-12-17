/**
 * The guests' Telegram Mini App as one app: a bar of tabs, the catalogue inside it, links that do not reload the
 * page (a reload of the catalogue or a flat has no Telegram SDK), and `/me?go=<path>`, which every button of the
 * bot opens. The guest side is the fake Telegram of the cabinet's tests and stubbed /guest-app answers; the
 * catalogue, the companies and the flats are the stand's own. Every page is a context of its own, as a phone.
 */

import { expect, test, type APIRequestContext, type Browser, type Page, type PlaywrightWorkerArgs } from '@playwright/test'
import { test as hostTest } from '../fixtures/e2e-auth'
import { ME, fakeTelegram, stubGuestApp, watchHostRequests, type Answers } from '../fixtures/guest-cabinet'
import { API_BASE, createTestProperty } from '../fixtures/test-data'

type Seen = { __same?: boolean; __back?: () => void; __backShown?: boolean; Telegram?: unknown }

const stampOf = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** A company of its own with its flats: [name, city] each; the site is in the catalogue. */
async function seed(request: APIRequestContext, slug: string, flats: [string, string][]) {
  expect((await request.put(`${API_BASE}/site`, { data: { slug, title: `Компания ${slug}`, in_catalog: true } })).ok()).toBeTruthy()
  const codes: Record<string, string> = {}
  for (const [name, city] of flats) {
    const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name }) })).json()
    await request.patch(`${API_BASE}/properties/${id}`, { data: { city } })
    await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${id}/pricing`, {
      data: { base_price: 12000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
    })
    codes[name] = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code
  }
  return codes
}

/** Another company, registered here: the fixture's one is the test's own. */
async function anotherCompany(playwright: PlaywrightWorkerArgs['playwright']) {
  const bare = await playwright.request.newContext()
  const tokens = await (
    await bare.post(`${API_BASE}/auth/register`, { data: { email: `${stampOf()}@gmail.com`, password: 'PlaywrightE2E123!', company_name: 'Playwright E2E' }, maxRetries: 3 })
  ).json()
  await bare.dispose()
  return playwright.request.newContext({ extraHTTPHeaders: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.access_token}` } })
}

async function phone(
  browser: Browser,
  baseURL: string | undefined,
  path: string,
  telegram: Parameters<typeof fakeTelegram>[1] = {},
  answers: Answers = {},
) {
  const context = await browser.newContext({ baseURL, locale: 'ru-RU', viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await fakeTelegram(page, telegram)
  await stubGuestApp(page, {}, answers)
  await page.goto(path)
  return page
}

// A mark on the window and the SDK's object: a full load loses both.
const markPage = (page: Page) => page.evaluate(() => ((window as unknown as Seen).__same = true))
const stillSamePage = (page: Page) => page.evaluate(() => (window as unknown as Seen).__same === true && Boolean((window as unknown as Seen).Telegram))
const pressBack = (page: Page) => page.evaluate(() => (window as unknown as Seen).__back?.())
const backShown = (page: Page) => page.evaluate(() => (window as unknown as Seen).__backShown === true)
const bar = (page: Page, name = 'Разделы') => page.getByRole('navigation', { name })

hostTest('catalogue, city, flat and back twice stay in one page; the bar is on the tabs only', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `app-${stamp}`
  const flat = `Студия ${stamp}`
  await seed(request, slug, [[flat, 'Алматы']])

  const page = await phone(browser, baseURL, '/me')
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await markPage(page)
  // «Брони»: the bar says so; «Друзьям» comes later, three tabs now.
  await expect(bar(page).getByRole('link')).toHaveCount(3)
  await expect(bar(page).getByRole('link', { name: 'Брони' })).toHaveAttribute('aria-current', 'page')
  await expect.poll(() => backShown(page)).toBe(false)

  await bar(page).getByRole('link', { name: 'Найти' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  await expect(bar(page).getByRole('link', { name: 'Найти' })).toHaveAttribute('aria-current', 'page')
  // A guest is no host: no way in and no block for hosts.
  await expect(page.getByRole('link', { name: 'Войти' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Сдаёте квартиры посуточно?' })).toHaveCount(0)
  await expect.poll(() => backShown(page)).toBe(false)

  await page.getByRole('navigation', { name: 'Город' }).getByRole('link', { name: 'Алматы' }).click()
  await expect(page).toHaveURL(/\/almaty$/)
  await expect(bar(page).getByRole('link', { name: 'Найти' })).toHaveAttribute('aria-current', 'page')

  await page.getByRole('link', { name: new RegExp(flat) }).click()
  await expect(page).toHaveURL(new RegExp(`/${slug}/`))
  await expect(page.getByRole('heading', { level: 1, name: flat })).toBeVisible()
  // A flat has its own bottom button, no bar; Telegram's Back is there.
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => backShown(page)).toBe(true)

  await pressBack(page)
  await expect(page).toHaveURL(/\/almaty$/)
  await expect(bar(page)).toBeVisible()
  await expect.poll(() => backShown(page)).toBe(false)
  await pressBack(page).catch(() => {})
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  // No full load on the way: the page and Telegram are the same.
  expect(await stillSamePage(page)).toBe(true)

  // The company's own page: «Все квартиры» of the flat, a page with no bar and with Back.
  await page.evaluate((path) => window.history.pushState({}, '', path), `/${slug}`)
  await expect(page.getByRole('link', { name: new RegExp(flat) })).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => backShown(page)).toBe(true)
  await page.context().close()
})

hostTest('a page opens at the top; Back returns to where the guest was', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `scr-${stamp}`
  const names = [`Студия ${stamp}`, `Лофт ${stamp}`, `Двушка ${stamp}`, `Пентхаус ${stamp}`]
  await seed(request, slug, names.map((name) => [name, 'Алматы']))
  const page = await phone(browser, baseURL, '/me')
  await page.setViewportSize({ width: 390, height: 600 })
  await bar(page).getByRole('link', { name: 'Найти' }).click()
  await page.getByRole('navigation', { name: 'Город' }).getByRole('link', { name: 'Алматы' }).click()
  await expect(page).toHaveURL(/\/almaty$/)
  const last = page.getByRole('link', { name: new RegExp(names[3]) })
  await expect(last).toBeVisible()
  await page.waitForTimeout(500)
  await last.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 150))
  const was = await page.evaluate(() => window.scrollY)
  expect(was).toBeGreaterThan(300)
  await page.waitForTimeout(300)
  await last.click()
  await expect(page.getByRole('heading', { level: 1, name: names[3] })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await pressBack(page)
  await expect(page).toHaveURL(/\/almaty$/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(was - 150)
  await page.context().close()
})

hostTest('outside the app every page is as it was: plain links, «Войти», the block for hosts, no bar', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const flat = `Студия ${stamp}`
  await seed(request, `out-${stamp}`, [[flat, 'Алматы']])
  const context = await browser.newContext({ baseURL, locale: 'ru-RU' })
  const page = await context.newPage()
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Войти' }).first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Сдаёте квартиры посуточно?' })).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await markPage(page)
  // A plain link: the page loads again, which drops the mark.
  const chip = page.getByRole('navigation', { name: 'Город' }).getByRole('link', { name: 'Алматы' })
  await expect(chip).toHaveAttribute('href', '/almaty')
  await chip.click()
  await expect(page).toHaveURL(/\/almaty$/)
  expect(await page.evaluate(() => (window as unknown as Seen).__same === true)).toBe(false)
  await expect(bar(page)).toHaveCount(0)
  await context.close()
})

test('`/me?go=` takes a signed-in guest to a booking and to a company, and replaces the entry', async ({ browser, baseURL }) => {
  const code = 'abcdefghjkmnpqrs'
  const booking = await phone(browser, baseURL, `/me?go=${encodeURIComponent(`/g/${code}`)}`)
  await expect(booking).toHaveURL(new RegExp(`/g/${code}$`))
  // The entry was replaced: nothing is behind the booking page, so Back goes to the cabinet.
  await expect.poll(() => backShown(booking)).toBe(true)
  await pressBack(booking)
  await expect(booking).toHaveURL(/\/me$/)
  await expect(booking.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await booking.context().close()

  const company = await phone(browser, baseURL, `/me?go=${encodeURIComponent('/munar?promo=LETO')}`)
  await expect(company).toHaveURL(/\/munar\?promo=LETO$/)
  await company.context().close()
})

for (const hostile of ['//evil.com', '/\\evil.com', '/%5Cevil.com', '/%2F%2Fevil.com', 'https://evil.com/', '/bookings', '/login', '/host']) {
  test(`\`/me?go=\` with ${hostile} opens /me`, async ({ browser, baseURL }) => {
    const page = await phone(browser, baseURL, `/me?go=${encodeURIComponent(hostile)}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Брони' }), hostile).toBeVisible()
    expect(new URL(page.url()).pathname + new URL(page.url()).search, hostile).toBe('/me')
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin)
    await page.context().close()
  })
}

hostTest('a company’s promo code goes on from `/me?go=`; another company’s page starts afresh', async ({ browser, request, baseURL, playwright }) => {
  const stamp = stampOf()
  const first = `one-${stamp}`
  const second = `two-${stamp}`
  await seed(request, first, [[`Студия ${stamp}`, 'Алматы']])
  const other = await anotherCompany(playwright)
  await seed(other, second, [[`Лофт ${stamp}`, 'Астана']])
  const page = await phone(browser, baseURL, `/me?go=${encodeURIComponent(`/${first}?promo=LETO`)}`)
  await expect(page).toHaveURL(new RegExp(`/${first}\\?promo=LETO$`))
  await expect(page.getByRole('link', { name: new RegExp(`Студия ${stamp}`) })).toHaveAttribute('href', /promo=LETO/)
  await markPage(page)
  // Inside the app one company's page gives way to another's: its own flats and its own promo code.
  await page.evaluate((path) => window.history.pushState({}, '', path), `/${second}?promo=ZIMA`)
  const tile = page.getByRole('link', { name: new RegExp(`Лофт ${stamp}`) })
  await expect(tile).toHaveAttribute('href', /promo=ZIMA/)
  await expect(tile).not.toHaveAttribute('href', /LETO/)
  await expect(page.getByRole('link', { name: new RegExp(`Студия ${stamp}`) })).toHaveCount(0)
  expect(await stillSamePage(page)).toBe(true)
  await other.dispose()
  await page.context().close()
})

hostTest('the catalogue of another city is a fresh list, not the first one under a new address', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const here = `Тестоград-А ${stamp}`
  const there = `Тестоград-Б ${stamp}`
  await seed(request, `cit-${stamp}`, [[`Студия А ${stamp}`, here], [`Студия Б ${stamp}`, there]])
  const page = await phone(browser, baseURL, '/me')
  await markPage(page)
  await bar(page).getByRole('link', { name: 'Найти' }).click()
  const chips = page.getByRole('navigation', { name: 'Город' })
  await chips.getByRole('link', { name: here }).click()
  await expect(page).toHaveURL(/\/catalog\?city=/)
  await expect(page.getByRole('link', { name: new RegExp(`Студия А ${stamp}`) })).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(`Студия Б ${stamp}`) })).toHaveCount(0)
  await chips.getByRole('link', { name: there }).click()
  await expect(page.getByRole('link', { name: new RegExp(`Студия Б ${stamp}`) })).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(`Студия А ${stamp}`) })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('city')).toBe(there)
  expect(await stillSamePage(page)).toBe(true)
  await page.context().close()
})

test('a guest with no number shares it first and is then taken where the button led', async ({ browser, baseURL }) => {
  const page = await phone(
    browser,
    baseURL,
    `/me?go=${encodeURIComponent('/g/abcdefghjkmnpqrs')}`,
    { contact: 'yes' },
    { session: (n) => (n === 0 ? { status: 404, body: { detail: { code: 'no_phone' } } } : { status: 200, body: { token: `t${n}`, me: ME } }) },
  )
  await expect(page.getByRole('heading', { name: 'Поделитесь номером' })).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Поделиться номером' }).click()
  await expect(page).toHaveURL(/\/g\/abcdefghjkmnpqrs$/, { timeout: 15_000 })
  await page.context().close()
})

test('a host’s token left in this browser does not throw the guest out of the catalogue', async ({ browser, baseURL }) => {
  const page = await phone(browser, baseURL, `/me?go=${encodeURIComponent('/')}`, { hostToken: true })
  const hostRequests = watchHostRequests(page)
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  await bar(page).getByRole('link', { name: 'Брони' }).click()
  await bar(page).getByRole('link', { name: 'Найти' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  expect(hostRequests()).toEqual([])
  await page.context().close()
})

test('a page opens in the picked language, then the account’s, then Telegram’s', async ({ browser, baseURL }) => {
  // Nothing picked: the account's language wins over Telegram's.
  const account = await phone(browser, baseURL, '/me', { saved: null, telegramLanguage: 'en' }, { me: { ...ME, language: 'kz' } })
  await expect(account.getByRole('heading', { level: 1, name: 'Брондар' })).toBeVisible()
  await bar(account, 'Бөлімдер').getByRole('link', { name: 'Табу' }).click()
  await expect(account.getByRole('heading', { level: 1 })).toHaveText('Тәуліктік пәтерлер')
  expect(await account.evaluate(() => localStorage.getItem('guest-language'))).toBeNull()
  await account.context().close()

  // What the guest picked before wins over the account's.
  const picked = await phone(browser, baseURL, '/me', { saved: 'en', telegramLanguage: 'kk' }, { me: { ...ME, language: 'kz' } })
  await expect(picked.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible()
  await picked.context().close()
})

test('a pick in the globe is saved to the account once, when it is ru, kz or en', async ({ browser, baseURL }) => {
  const log: NonNullable<Answers['log']> = []
  const page = await phone(browser, baseURL, '/me/profile', {}, { log })
  const patches = () => log.filter((call) => call.method === 'PATCH').map((call) => call.body)
  await page.getByRole('button', { name: /^Язык/ }).click()
  await page.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible()
  await expect.poll(patches).toEqual([{ language: 'en' }])
  // On the catalogue too, and a language the account cannot hold is only picked.
  await bar(page, 'Sections').getByRole('link', { name: 'Find' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Flats by the night')
  await page.getByRole('button', { name: /^Language/ }).click()
  await page.getByRole('radio', { name: 'Deutsch' }).click()
  await expect(page.getByRole('navigation', { name: 'Bereiche' })).toBeVisible()
  await page.waitForTimeout(300)
  expect(patches()).toEqual([{ language: 'en' }])
  await page.context().close()
})

test('after Telegram’s «Reload page» (the mark kept, the SDK gone) a tap on «Брони» loads the page in full', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, locale: 'ru-RU' })
  const page = await context.newPage()
  await page.addInitScript(() => {
    localStorage.setItem('guest-language', 'ru')
    sessionStorage.setItem('guest_app', '1')
  })
  await page.goto('/')
  await expect(bar(page)).toBeVisible()
  await markPage(page)
  await bar(page).getByRole('link', { name: 'Брони' }).click()
  await expect(page).toHaveURL(/\/me$/)
  // A full load: what the page was marked with is gone.
  expect(await page.evaluate(() => (window as unknown as Seen).__same === true)).toBe(false)
  await context.close()
})
