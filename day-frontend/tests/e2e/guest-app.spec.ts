/**
 * The guests' Telegram Mini App as one app: a bar of tabs, the catalogue inside it, links that do not reload the
 * page (a reload of the catalogue or a flat has no Telegram SDK), and `/me?go=<path>`, which every button of the
 * bot opens. The guest side is the fake Telegram of the cabinet's tests and stubbed /guest-app answers; the
 * catalogue, the companies and the flats are the stand's own. Every page is a context of its own, as a phone.
 */

import { expect, test, type APIRequestContext, type Browser, type Page, type PlaywrightWorkerArgs } from '@playwright/test'
import { test as hostTest } from '../fixtures/e2e-auth'
import { ME, fakeTelegram, stay, stubGuestApp, watchHostRequests, type Answers } from '../fixtures/guest-cabinet'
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
  // «Брони»: the bar says so; four tabs, «Друзьям» the third.
  await expect(bar(page).getByRole('link')).toHaveText(['Найти', 'Брони', 'Друзьям', 'Профиль'])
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
  // The mark stays in the address once the page has settled (the booking is the catalogue's by it).
  await expect.poll(() => page.url()).toContain('from=catalog')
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
  // A scroll and a tap at once: the router writes that scroll down when the address is already the flat's.
  await last.evaluate((link: HTMLElement) => {
    window.scrollBy(0, -20)
    link.click()
  })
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

// ---- Booking from the app: the form is filled in, the token goes with it, the page opens inside ----

const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const PAGE_CODE = 'abcdefghjkmnpqrs'

type Sent = { auth: string | null; body: { name: string; phone: string } }

/** The booking's answer as the server gives it: the page's code only to a request with a guest's token. The server's
 *  own rule (a token of the same number) is tested in tests/test_guest_hold.py; here it is the page's part. */
async function stubBooking(page: Page, sent: Sent[], { codeAlways = false } = {}) {
  await page.route('**/api/v1/public/stays/*/book', (route) => {
    const request = route.request()
    const auth = request.headers().authorization ?? null
    sent.push({ auth, body: request.postDataJSON() })
    return route.fulfill({
      status: 201,
      json: {
        flat: 'x', status: 'pending', expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), deposit: null,
        phone: '+7 701 *** ** 42', guests: 2, total: 36000, guest_code: auth || codeAlways ? PAGE_CODE : null,
      },
    })
  })
}

/** The flat's page with three nights picked and the booking sheet open. */
async function openSheet(page: Page, slug: string, code: string) {
  await page.evaluate((path) => window.history.pushState({}, '', path), `/${slug}/${code}?in=${day(10)}&out=${day(13)}`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  return page.getByRole('dialog')
}

hostTest('in the app the form holds the account, the booking goes with the guest’s token, the page opens inside the app and «Брони» is read again', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `bk-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const log: NonNullable<Answers['log']> = []
  const sent: Sent[] = []
  let lists = 0
  const page = await phone(browser, baseURL, '/me', {}, {
    log,
    bookings: (n) => {
      lists = n + 1
      return { status: 200, body: { current: [], upcoming: n === 0 ? [] : [stay({ title: 'Студия с новой бронью' })], past: [] } }
    },
  })
  await stubBooking(page, sent)
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  expect(lists).toBe(1)
  await markPage(page)

  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByLabel('Имя')).toHaveValue(ME.name)
  await expect(sheet.getByLabel('Номер Kaspi для счёта')).toHaveValue('+7 701 555 01 42')
  // Both can be changed.
  await sheet.getByLabel('Имя').fill('Жанар')
  await sheet.getByRole('button', { name: 'Забронировать' }).click()

  // The token of the cabinet's own sign-in, and the number as typed in the form.
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toEqual({ auth: 'Bearer token-0', body: expect.objectContaining({ name: 'Жанар', phone: ME.phone }) })
  await expect(page.getByText('За ночи 36 000 ₸ — до заселения')).toBeVisible()
  // Inside Telegram the guest has the bot already.
  await expect(page.getByRole('link', { name: 'Открыть в Telegram' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Открыть страницу брони' }).click()
  await expect(page).toHaveURL(new RegExp(`/g/${PAGE_CODE}$`))
  expect(await stillSamePage(page)).toBe(true)

  // «Брони» asks again and shows the new stay.
  await page.evaluate(() => window.history.pushState({}, '', '/me'))
  await expect(page.getByText('Студия с новой бронью')).toBeVisible()
  expect(lists).toBeGreaterThanOrEqual(2)
  await page.context().close()
})

hostTest('a refused token signs in again before the booking, and the code comes', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `rf-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const log: NonNullable<Answers['log']> = []
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/me', {}, { log })
  await stubBooking(page, sent)
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  // The token has expired meanwhile: the next «me» is refused once.
  let refuse = true
  await page.route('**/api/v1/guest-app/me', (route) => {
    if (refuse && route.request().method() === 'GET') {
      refuse = false
      return route.fulfill({ status: 401, json: { detail: 'Missing or invalid credentials' } })
    }
    return route.fallback()
  })
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByRole('link', { name: 'Открыть страницу брони' })).toBeVisible()
  expect(sent.map((s) => s.auth)).toEqual(['Bearer token-1'])
  expect(log.filter((call) => call.path === '/guest-app/session')).toHaveLength(2)
  await page.context().close()
})

hostTest('when signing in fails the booking still goes through, without the code', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `nf-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/me', {}, {
    session: (n) => (n === 0 ? { status: 200, body: { token: 'token-0', me: ME } } : { status: 500, body: { detail: 'down' } }),
  })
  await stubBooking(page, sent)
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  let refuse = true
  await page.route('**/api/v1/guest-app/me', (route) => {
    if (refuse && route.request().method() === 'GET') {
      refuse = false
      return route.fulfill({ status: 401, json: { detail: 'Missing or invalid credentials' } })
    }
    return route.fallback()
  })
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(page.getByTestId('page-from-host')).toBeVisible()
  expect(sent.map((s) => s.auth)).toEqual([null])
  await page.context().close()
})

for (const [label, bot] of [['names the bot', 'day_guest_bot'], ['names none', null]] as const) {
  hostTest(`outside the app the form is empty, no token goes, and «Открыть в Telegram» is there only when the server ${label}`, async ({ browser, request, baseURL }) => {
    const stamp = stampOf()
    const slug = `ob-${stamp}`
    const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
    const log: NonNullable<Answers['log']> = []
    const sent: Sent[] = []
    const page = await phone(browser, baseURL, '/', { inside: false }, { log, bot })
    await stubBooking(page, sent, { codeAlways: true })
    const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
    await expect(sheet.getByLabel('Имя')).toHaveValue('')
    await expect(sheet.getByLabel('Номер Kaspi для счёта')).toHaveValue('')
    await sheet.getByLabel('Имя').fill('Айгерим')
    await sheet.getByLabel('Номер Kaspi для счёта').fill('+7 701 555 01 42')
    await sheet.getByRole('button', { name: 'Забронировать' }).click()
    await expect(page.getByRole('link', { name: 'Открыть страницу брони' })).toBeVisible()
    expect(sent.map((s) => s.auth)).toEqual([null])
    // No call to the guests' app at all: the guest never signed in.
    expect(log.filter((call) => call.path !== '/public/config')).toEqual([])
    const chat = page.getByRole('link', { name: 'Открыть в Telegram' })
    if (bot) {
      await expect(chat).toHaveAttribute('href', `https://t.me/${bot}?start=g`)
      await expect(page.getByText('Бот напишет, когда бронь подтвердится и когда откроется адрес.')).toBeVisible()
    } else {
      await expect(chat).toHaveCount(0)
    }
    await page.context().close()
  })
}

/** The guest's page as the server answers it: a stay to come, or a closed one. */
function panelAnswer(closed: boolean) {
  const today = day(0)
  return {
    closed,
    today,
    company: { slug: 'munar', title: 'Munar', logo_url: null, accent_color: null, whatsapp: '77001234567' },
    guest_name: 'Айда',
    booking: {
      status: closed ? 'cancelled' : 'confirmed', rental_mode: 'daily', check_in: `${day(4)}T14:00:00`, check_out: `${day(7)}T12:00:00`,
      adults: 1, total: 40000, paid: 40000, remaining: 0,
    },
    flat: {
      name: '2-комнатная у парка', address: 'Алматы', latitude: null, longitude: null, map_url: null,
      check_in_hour: 14, check_out_hour: 12, house_rules: null, check_out_instructions: null,
    },
    access: null,
    lead_hours: 24,
  }
}

for (const [label, bot, closed, shown] of [
  ['names the bot', 'day_guest_bot', false, true],
  ['names none', null, false, false],
  ['names the bot, on a closed stay', 'day_guest_bot', true, false],
] as const) {
  test(`/g/ outside Telegram: the black card is ${shown ? 'there' : 'not there'} when the server ${label}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, locale: 'ru-RU', viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    await fakeTelegram(page, { inside: false })
    await page.route('**/api/v1/public/config', (route) => route.fulfill({ json: { guest_bot: bot } }))
    await page.route(`**/api/v1/public/guest/${PAGE_CODE}`, (route) => route.fulfill({ json: panelAnswer(closed) }))
    await page.goto(`/g/${PAGE_CODE}`)
    await expect(page.getByText('Здравствуйте, Айда!')).toBeVisible()
    const card = page.getByTestId('telegram-card')
    if (shown) {
      await expect(card.getByRole('heading', { name: 'Бронь и новости — в Telegram' })).toBeVisible()
      await expect(card.getByRole('link', { name: 'Открыть в Telegram' })).toHaveAttribute('href', `https://t.me/${bot}?start=g`)
    } else {
      await expect(card).toHaveCount(0)
    }
    await context.close()
  })
}

test('/g/ inside Telegram has no «Открыть в Telegram»', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, locale: 'ru-RU' })
  const page = await context.newPage()
  await fakeTelegram(page)
  await page.route('**/api/v1/public/config', (route) => route.fulfill({ json: { guest_bot: 'day_guest_bot' } }))
  await page.route(`**/api/v1/public/guest/${PAGE_CODE}`, (route) => route.fulfill({ json: panelAnswer(false) }))
  await page.goto(`/g/${PAGE_CODE}`)
  await expect(page.getByText('Здравствуйте, Айда!')).toBeVisible()
  await expect(page.getByTestId('telegram-card')).toHaveCount(0)
  await context.close()
})

// ---- The guest's discount for friends in the booking sheet ----

type Asked = { auth: string | null; rewards: string | null; promo: string | null }
type QuoteOver = { available?: number | null; longStay?: boolean; promoTaken?: boolean }

/** The quote as the server answers it: the stay at 12 000 a night for three nights, the guest's discounts (10 % each,
 *  two at most) when `rewards` is asked, a host's code `LETO` of 10 %, and the long-stay discount when `longStay`. */
async function stubQuote(page: Page, asked: Asked[], over: () => QuoteOver = () => ({})) {
  await page.route('**/api/v1/public/stays/*/quote**', (route) => {
    const request = route.request()
    const params = new URL(request.url()).searchParams
    const entry = { auth: request.headers().authorization ?? null, rewards: params.get('rewards'), promo: params.get('promo') }
    asked.push(entry)
    const { available = 2, longStay = false, promoTaken = true } = over()
    const signedIn = entry.auth != null
    const used = signedIn && entry.rewards && available != null && !longStay ? Math.min(available, 2) : 0
    const promo = entry.promo === 'LETO' && promoTaken && !longStay
    const taken = used * 3600 + (promo ? 3600 : 0)
    return route.fulfill({
      json: {
        nights: 3, total: 36000 - taken - (longStay ? 5400 : 0), extra_guests: 0, discount: taken + (longStay ? 5400 : 0),
        promo_code: promo ? 'LETO' : null, promo_kind: used ? 'reward' : promo ? 'promo' : null, promo_discount: taken,
        promo_refusal: longStay && (entry.promo || entry.rewards) ? 'long_stay' : null, promo_min_nights: null,
        ...(signedIn ? { rewards_available: available, rewards_used: used } : {}),
      },
    })
  })
}

const bookedWith = (sent: { body: unknown }[]) => sent.map((s) => (s.body as { use_rewards?: boolean }).use_rewards ?? false)

hostTest('the switch for friends is on from the start, takes the discount, and goes with the booking', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `rw-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const sent: Sent[] = []
  const log: NonNullable<Answers['log']> = []
  const page = await phone(browser, baseURL, '/me/friends', {}, {
    log,
    referral: { status: 200, body: { code: 'T8N4RW6', link: 'https://day.example.com/?promo=T8N4RW6', friends_came: 2, available: 2, percent: 20, burns_at: '2028-01-06', limit_reached: false } },
  })
  await stubQuote(page, asked)
  await stubBooking(page, sent)
  await expect(page.getByRole('heading', { level: 1, name: 'Друзьям' })).toBeVisible()
  expect(log.filter((call) => call.path === '/guest-app/referral')).toHaveLength(1)

  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  const toggle = sheet.getByRole('switch', { name: /Использовать мою скидку/ })
  await expect(toggle).toHaveAccessibleName('Использовать мою скидку 20 % За приехавших друзей. Не больше 10 000 ₸.')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  // The price is the server's: nights 36 000 before, 28 800 now, and the line says what it took.
  await expect(sheet.getByTestId('sheet-before')).toHaveText('36 000 ₸')
  await expect(sheet.getByTestId('sheet-total')).toHaveText('28 800 ₸')
  await expect(sheet.getByTestId('sheet-reward')).toHaveText('Скидка за друзей 20 %−7 200 ₸')
  // The quote came with the guest's token, and asked for the discount.
  expect(asked.at(-1)).toEqual({ auth: 'Bearer token-0', rewards: 'true', promo: null })

  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(bookedWith(sent)).toEqual([true])
  // «Друзьям» reads the discounts again: the booking spent them.
  await page.getByRole('link', { name: 'Открыть страницу брони' }).click()
  await page.evaluate(() => window.history.pushState({}, '', '/me/friends'))
  await expect.poll(() => log.filter((call) => call.path === '/guest-app/referral').length).toBe(2)
  await page.context().close()
})

hostTest('one discount is enough when the cap is reached: the title says what the price takes, and why one is left', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `cp-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  // The server's rule for a big stay: one discount gives the most; the second is left.
  await page.route('**/api/v1/public/stays/*/quote**', (route) =>
    route.fulfill({
      json: { nights: 3, total: 110000, extra_guests: 0, discount: 10000, promo_code: null, promo_kind: 'reward', promo_discount: 10000, promo_refusal: null, rewards_available: 2, rewards_used: 1 },
    }),
  )
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByRole('switch')).toHaveAccessibleName(/Использовать мою скидку 10\s%/)
  await expect(sheet.getByText('Хватило одной скидки: больше 10 000 ₸ не бывает. Вторая останется на следующую бронь.')).toBeVisible()
  await expect(sheet.getByTestId('sheet-reward')).toHaveText('Скидка за друзей 10 %−10 000 ₸')
  await page.context().close()
})

hostTest('turned off, the price is asked without the discount and the booking does not spend it', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `of-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await stubQuote(page, asked)
  await stubBooking(page, sent)
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByTestId('sheet-reward')).toBeVisible()
  await sheet.getByRole('switch').click()
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(sheet.getByTestId('sheet-reward')).toHaveCount(0)
  await expect(sheet.getByTestId('sheet-total')).toHaveText('36 000 ₸')
  expect(asked.at(-1)).toEqual({ auth: 'Bearer token-0', rewards: null, promo: null })
  // Still the full title: the guest sees what the switch would take.
  await expect(sheet.getByRole('switch')).toHaveAccessibleName(/Использовать мою скидку 20\s%/)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(bookedWith(sent)).toEqual([false])
  await page.context().close()
})

hostTest('a code from the address starts with the switch off; the switch and a code take each other off, with a word', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `pr-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await stubQuote(page, asked)
  await page.evaluate((path) => window.history.pushState({}, '', path), `/${slug}/${codes[`Студия ${stamp}`]}?in=${day(10)}&out=${day(13)}&promo=LETO`)
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(sheet.getByTestId('sheet-promo')).toBeVisible()
  expect(asked.at(-1)).toEqual({ auth: 'Bearer token-0', rewards: null, promo: 'LETO' })

  // The switch on: the code goes, and the guest is told.
  await sheet.getByRole('switch').click()
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await expect(sheet.getByTestId('sheet-promo')).toHaveCount(0)
  await expect(sheet.getByText('Промокод убран: вместе со скидкой за друзей он не действует.')).toBeVisible()
  await expect(sheet.getByTestId('sheet-reward')).toBeVisible()
  expect(asked.at(-1)).toEqual({ auth: 'Bearer token-0', rewards: 'true', promo: null })

  // A code typed: the switch goes off, and the guest is told.
  await sheet.getByRole('button', { name: 'Есть промокод?' }).click()
  await sheet.getByLabel('Промокод').fill('LETO')
  await sheet.getByRole('button', { name: 'Применить' }).click()
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(sheet.getByText('Скидка за друзей выключена: вместе с промокодом она не действует.')).toBeVisible()
  // The price with the code was asked at the start already: the cache answers, no new request.
  await expect(sheet.getByTestId('sheet-promo')).toBeVisible()
  await page.context().close()
})

hostTest('another number in the form turns the switch off and says why; the own number turns it on again', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `nm-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await stubQuote(page, asked)
  await stubBooking(page, sent)
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'true')

  await sheet.getByLabel('Номер Kaspi для счёта').fill('+7 707 123 45 67')
  const toggle = sheet.getByRole('switch')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(toggle).toBeDisabled()
  await expect(sheet.getByText('Скидка за друзей действует только на ваш номер в Day. Верните его, и скидка включится.')).toBeVisible()
  await expect(sheet.getByTestId('sheet-reward')).toHaveCount(0)
  expect(asked.at(-1)).toEqual({ auth: 'Bearer token-0', rewards: null, promo: null })
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(bookedWith(sent)).toEqual([false])
  await page.context().close()
})

hostTest('when the long-stay discount is bigger the switch gives way to a sentence, and nothing is spent', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `ls-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await stubQuote(page, asked, () => ({ longStay: true }))
  await stubBooking(page, sent)
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByTestId('reward-kept')).toHaveText('Скидка за срок больше: вашу сохраним')
  await expect(sheet.getByRole('switch')).toHaveCount(0)
  await expect(sheet.getByTestId('sheet-reward')).toHaveCount(0)
  // The long-stay discount is on the price as any discount is.
  await expect(sheet.getByText('Скидка', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(bookedWith(sent)).toEqual([false])
  await page.context().close()
})

for (const [reason, sentence] of [
  ['sign_in', 'Не получилось войти в Day. Бронь не сделана. Закройте приложение, откройте его снова и забронируйте ещё раз.'],
  ['other_number', 'Скидка за друзей действует только на ваш номер в Day. Бронь не сделана, скидка выключена. Нажмите «Забронировать» ещё раз.'],
  ['not_accepted', 'Скидку за друзей здесь больше не дают. Бронь не сделана. Цена теперь без скидки.'],
  ['none_left', 'Скидка за друзей уже потрачена или сгорела. Бронь не сделана. Цена теперь без скидки.'],
] as const) {
  hostTest(`a booking refused with «${reason}» says so, keeps the form filled and, when the discount is gone, asks the price again`, async ({ browser, request, baseURL }) => {
    const stamp = stampOf()
    const slug = `rj-${reason.slice(0, 3)}-${stamp}`
    const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
    const asked: Asked[] = []
    let left: number | null = 2
    const page = await phone(browser, baseURL, '/me')
    // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
    await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
    await stubQuote(page, asked, () => ({ available: left }))
    await page.route('**/api/v1/public/stays/*/book', (route) => {
      if (reason === 'none_left') left = 0
      if (reason === 'not_accepted') left = null
      return route.fulfill({ status: 422, json: { detail: { code: 'rewards_refused', reason } } })
    })
    const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
    await sheet.getByLabel('Имя').fill('Жанар')
    await expect(sheet.getByTestId('sheet-reward')).toBeVisible()
    const quotes = asked.length
    await sheet.getByRole('button', { name: 'Забронировать' }).click()
    await expect(sheet.getByRole('alert').filter({ hasText: sentence })).toBeVisible()
    // The form is as it was.
    await expect(sheet.getByLabel('Имя')).toHaveValue('Жанар')
    await expect(sheet.getByLabel('Номер Kaspi для счёта')).toHaveValue('+7 701 555 01 42')
    if (reason === 'none_left' || reason === 'not_accepted') {
      await expect.poll(() => asked.length).toBeGreaterThan(quotes)
      await expect(sheet.getByRole('switch')).toHaveCount(0)
      await expect(sheet.getByTestId('sheet-total')).toHaveText('36 000 ₸')
    }
    if (reason === 'other_number') await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    await page.context().close()
  })
}

hostTest('a code and the discount sent together are refused: the discount goes off and the form stays', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `wp-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const page = await phone(browser, baseURL, '/me')
  // The cabinet has signed in: the sheet then opens with the account's name and number, and the quote has a token.
  await expect(page.getByRole('heading', { level: 1, name: 'Брони' })).toBeVisible()
  await stubQuote(page, [])
  await page.route('**/api/v1/public/stays/*/book', (route) => route.fulfill({ status: 422, json: { detail: { code: 'rewards_with_promo' } } }))
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect(sheet.getByRole('alert').filter({ hasText: 'Промокод и скидка за друзей вместе не действуют.' })).toBeVisible()
  await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(sheet.getByLabel('Имя')).toHaveValue(ME.name)
  await page.context().close()
})

hostTest('outside the app there is no switch, and the quote carries no token', async ({ browser, request, baseURL }) => {
  const stamp = stampOf()
  const slug = `no-${stamp}`
  const codes = await seed(request, slug, [[`Студия ${stamp}`, 'Алматы']])
  const asked: Asked[] = []
  const sent: Sent[] = []
  const page = await phone(browser, baseURL, '/', { inside: false })
  await stubQuote(page, asked)
  await stubBooking(page, sent, { codeAlways: true })
  const sheet = await openSheet(page, slug, codes[`Студия ${stamp}`])
  await expect(sheet.getByTestId('sheet-total')).toHaveText('36 000 ₸')
  await expect(sheet.getByRole('switch')).toHaveCount(0)
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.every((q) => q.auth === null && q.rewards === null)).toBe(true)
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel('Номер Kaspi для счёта').fill('+7 701 555 01 42')
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0].body).not.toHaveProperty('use_rewards')
  await page.context().close()
})
