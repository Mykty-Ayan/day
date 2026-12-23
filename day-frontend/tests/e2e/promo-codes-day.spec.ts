/**
 * A Day promo code at the host: the block under the host's own codes, the owner's switch with its confirmation,
 * the manager's view without a switch, a code that is off or expired, and a Day code on a booking made by hand.
 * A Day code cannot be made through the app in a browser test, so the Day API (the list and the participation)
 * and the price are answered here from memory; what the server decides is tested in pytest.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestPricing, createTestProperty, futureDate } from '../fixtures/test-data'

type Code = Record<string, unknown> & { id: string; code: string; joined: boolean }

const base = {
  discount_fixed: null, book_until: null, stay_from: null, stay_until: null, min_nights: 1,
  max_uses: null, once_per_guest: false, calendar_nights: false, is_active: true, created_at: '2026-12-19T10:00:00',
  uses: 0, expired: false, joined: false,
}
const ZIMA: Code = { ...base, id: 'd-zima', code: 'ZIMA', discount_percent: '10.00', book_until: '2099-01-31', stay_from: '2099-01-01', stay_until: '2099-02-28', min_nights: 2, once_per_guest: true, calendar_nights: true, uses: 3, joined: true }
const VESNA: Code = { ...base, id: 'd-vesna', code: 'VESNA', discount_percent: '7.00', book_until: '2099-03-31' }
const OSEN: Code = { ...base, id: 'd-osen', code: 'OSEN', discount_percent: '15.00', is_active: false }
const LETO: Code = { ...base, id: 'd-leto', code: 'LETO', discount_fixed: '3000.00', discount_percent: null, book_until: '2020-08-31', expired: true }

/** The Day API in memory. `refuse` is the status the next change of participation answers, if any. */
async function dayCodes(page: Page, list: Code[], { refuse }: { refuse?: number } = {}) {
  const codes = list.map((c) => ({ ...c }))
  const sent: unknown[] = []
  await page.route('**/api/v1/promo-codes/day', (route) => route.fulfill({ json: codes }))
  await page.route('**/api/v1/promo-codes/day/*/participation', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').slice(-2)[0]
    sent.push(route.request().postDataJSON())
    if (refuse) return route.fulfill({ status: refuse, json: { detail: 'refused' } })
    const found = codes.find((c) => c.id === id) as Code
    found.joined = (route.request().postDataJSON() as { joined: boolean }).joined
    return route.fulfill({ json: found })
  })
  return sent
}

/** The signed-in user told as a manager: the server would answer the same for the role. */
async function asManager(page: Page) {
  await page.route('**/api/v1/auth/me', async (route) => {
    const res = await route.fetch()
    route.fulfill({ response: res, json: { ...(await res.json()), role: 'manager' } })
  })
}

const block = (page: Page) => page.getByRole('region', { name: 'Day promo codes' })

test('the owner joins a code through the confirmation, sees the mark, and leaves with no question', async ({ page }) => {
  const sent = await dayCodes(page, [ZIMA, VESNA])
  await page.goto('/promo-codes')
  const day = block(page)
  const zima = day.getByRole('listitem').filter({ hasText: 'ZIMA' })
  await expect(zima).toContainText('−10 %')
  await expect(zima).toContainText('You pay the discount')
  // The owner agrees to pay on the calendar prices too, so the condition is in sight.
  await expect(zima).toContainText('Calendar prices too')
  await expect(zima).toContainText('Your bookings with this code: 3')
  await expect(zima).toContainText('You take part')
  await expect(zima.getByRole('switch', { name: 'Take part' })).toBeChecked()

  const vesna = day.getByRole('listitem').filter({ hasText: 'VESNA' })
  await expect(vesna).not.toContainText('You take part')
  await vesna.getByRole('switch', { name: 'Take part' }).click()
  const ask = page.getByRole('dialog', { name: 'Take part in promo code VESNA?' })
  await expect(ask).toContainText('You pay the discount')
  await expect(ask).toContainText('7 % off the nights')
  await expect(ask).toContainText('Book by')
  await expect(ask).toContainText('You can leave at any time. Bookings already made do not change.')
  expect(sent).toEqual([])
  await ask.getByRole('button', { name: 'Take part' }).click()
  await expect(ask).toHaveCount(0)
  // Polled: the dialog closes before the request reaches the route.
  await expect.poll(() => sent).toEqual([{ joined: true }])
  await expect(vesna).toContainText('You take part')

  await vesna.getByRole('switch', { name: 'Take part' }).click()
  await expect(vesna).not.toContainText('You take part')
  expect(sent).toEqual([{ joined: true }, { joined: false }])
})

test('Cancel in the confirmation sends nothing', async ({ page }) => {
  const sent = await dayCodes(page, [VESNA])
  await page.goto('/promo-codes')
  await block(page).getByRole('switch', { name: 'Take part' }).click()
  const ask = page.getByRole('dialog', { name: 'Take part in promo code VESNA?' })
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await expect(block(page).getByRole('switch', { name: 'Take part' })).not.toBeChecked()
  expect(sent).toEqual([])
})

test('a manager sees the codes and the owner’s word, with no switch', async ({ page }) => {
  await asManager(page)
  const sent = await dayCodes(page, [ZIMA, VESNA])
  await page.goto('/promo-codes')
  const day = block(page)
  await expect(day.getByRole('listitem')).toHaveCount(2)
  await expect(day.getByRole('switch')).toHaveCount(0)
  await expect(day.getByRole('listitem').filter({ hasText: 'ZIMA' })).toContainText('You take part')
  await expect(day.getByRole('listitem').filter({ hasText: 'VESNA' })).toContainText('You do not take part')
  await expect(day.getByText('The owner decides', { exact: true })).toHaveCount(2)
  expect(sent).toEqual([])
})

test('a code that is off or expired cannot be joined; one that was joined can be left', async ({ page }) => {
  const sent = await dayCodes(page, [OSEN, LETO, { ...ZIMA, id: 'd-old', code: 'OLD', is_active: false }])
  await page.goto('/promo-codes')
  const day = block(page)
  const off = day.getByRole('listitem').filter({ hasText: 'OSEN' })
  await expect(off).toContainText('Switched off')
  await expect(off).toContainText('Cannot take part: Day switched the code off')
  await expect(off.getByRole('switch')).toBeDisabled()
  const expired = day.getByRole('listitem').filter({ hasText: 'LETO' })
  await expect(expired).toContainText('Expired')
  await expect(expired).toContainText('−3,000')
  await expect(expired.getByRole('switch')).toBeDisabled()

  const joined = day.getByRole('listitem').filter({ hasText: 'OLD' })
  await expect(joined).toContainText('Switched off')
  await expect(joined.getByRole('switch')).toBeEnabled()
  await joined.getByRole('switch').click()
  // Polled: the click returns before the request reaches the route.
  await expect.poll(() => sent).toEqual([{ joined: false }])
})

test('with no Day codes the block is not there', async ({ page }) => {
  await dayCodes(page, [])
  await page.goto('/promo-codes')
  await expect(page.getByRole('heading', { name: 'Promo codes' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Day promo codes' })).toHaveCount(0)
})

test('a code that stopped working while the page was open is said, and the list is read again', async ({ page }) => {
  await dayCodes(page, [VESNA], { refuse: 409 })
  await page.goto('/promo-codes')
  await block(page).getByRole('switch', { name: 'Take part' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Take part' }).click()
  await expect(page.getByRole('alert')).toContainText('The code no longer works')
  await expect(block(page).getByRole('switch')).not.toBeChecked()
})

test('a refusal for the role says the owner decides', async ({ page }) => {
  await dayCodes(page, [VESNA], { refuse: 403 })
  await page.goto('/promo-codes')
  await block(page).getByRole('switch', { name: 'Take part' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Take part' }).click()
  await expect(page.getByRole('alert')).toContainText('Only the owner can change participation')
})

test('a name a Day code has is refused when the host makes its own code', async ({ page }) => {
  await page.route('**/api/v1/promo-codes', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 409, json: { detail: 'taken' } }) : route.fallback(),
  )
  await page.goto('/promo-codes')
  await page.getByRole('button', { name: 'Add promo code' }).click()
  const panel = page.getByRole('dialog', { name: 'New promo code' })
  await panel.locator('#promo-code').fill('ZIMA')
  await panel.locator('#promo-value').fill('10')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByRole('alert')).toContainText('at your company or at Day')
  await expect(panel.locator('#promo-code')).toHaveAttribute('aria-invalid', 'true')
})

/** An active object at 10 000 a night. */
async function object(request: import('@playwright/test').APIRequestContext) {
  const made = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  expect(made.ok(), await made.text()).toBeTruthy()
  const prop = await made.json()
  expect((await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })).ok()).toBeTruthy()
  const pricing = await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
    data: createTestPricing({ base_price: 10000, weekend_markup: 0 }),
  })
  expect(pricing.ok(), await pricing.text()).toBeTruthy()
  return prop.id as string
}

const quote = (over: object = {}) => ({
  nights: 2, hours: 0, unit_label: 'night', base_total: 20000, weekend_surcharge: 0, seasonal_adjustment: 0,
  extra_guest_surcharge: 0, discount_amount: 0, total: 18000, promo_discount: 2000, promo_kind: 'day',
  promo_refusal: null, promo_min_nights: null, ...over,
})

test('a booking made by hand with a Day code names it in the price line, and a refusal at saving is said at the field', async ({ page, request }) => {
  const propertyId = await object(request)
  await page.route('**/api/v1/bookings/calculate-price', (route) => route.fulfill({ json: quote({ discount_amount: 3000 }) }))
  await page.route('**/api/v1/bookings', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 422, json: { detail: { code: 'promo_refused', reason: 'unavailable' } } })
      : route.fallback(),
  )
  await page.goto(`/bookings/new?property_id=${propertyId}&check_in=${futureDate(30)}&check_out=${futureDate(32)}`)
  await page.locator('#create-guest-phone').fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
  await page.locator('#create-guest-name').fill('Promo Guest')
  const field = page.getByLabel('Promo code', { exact: true })
  await field.fill('zima')
  const price = page.locator('main aside')
  await expect(price.getByText('Day promo code ZIMA', { exact: true }).locator('..')).toContainText('−2,000')
  // The discount line (3 000 of it, 2 000 the code's) uses the real minus sign, as the code's line does.
  await expect(price.getByText('Discount', { exact: true }).locator('..')).toContainText('−1,000')

  await page.getByRole('button', { name: 'Create Booking' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The promo code is no longer valid' })).toBeVisible()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(/\/bookings\/new/)
})

test('the Mini App’s new booking names a Day code in the price too', async ({ page, authTokens }) => {
  const flat = {
    property_id: '00000000-0000-0000-0000-0000000000b1', name: 'Studio by the park', internal_name: 'B1', rental_mode: 'daily',
    rooms: 1, beds: 1, max_guests: 2, bathrooms: 1, total_price: 36000, price_error: null, position: 1,
  }
  await page.route('**/api/v1/bookings/availability?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    route.fulfill({ json: { check_in: params.get('check_in'), check_out: params.get('check_out'), rental_mode: params.get('rental_mode'), items: [flat], busy: [] } })
  })
  await page.route('**/api/v1/guests?*', (route) => route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 50 } }))
  await page.route('**/api/v1/blacklist/check?*', (route) => route.fulfill({ json: { warned: false, message: '' } }))
  await page.route('**/api/v1/bookings/calculate-price', (route) =>
    route.fulfill({ json: quote({ nights: 1, base_total: 36000, total: 32400, promo_discount: 3600 }) }),
  )
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Show free' }).click()
  await page.getByRole('button', { name: /Studio by the park/ }).click()
  await page.getByLabel("Guest's phone").fill('+7 777 123 45 67')
  await page.getByLabel('Guest name').fill('Айгерим')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByLabel('Promo code', { exact: true }).fill('zima')
  await expect(page.getByText('Day promo code ZIMA', { exact: true }).locator('..')).toContainText('−3,600 ₸')
})

/** The price as the server answers it: with the code's discount only when a code is asked. */
const priceFor = (nights: number, base: number) => (route: import('@playwright/test').Route) => {
  const asked = route.request().postDataJSON()
  route.fulfill({
    json: asked.promo_code
      ? quote({ nights, base_total: base, total: base * 0.9, promo_discount: base * 0.1 })
      : quote({ nights, base_total: base, total: base, promo_discount: 0, promo_kind: null }),
  })
}

test('after a Day code is refused at saving the form prices without it, until the code or the booking changes', async ({ page, request }) => {
  const propertyId = await object(request)
  const saved: Array<{ promo_code?: string }> = []
  await page.route('**/api/v1/bookings/calculate-price', priceFor(2, 20000))
  await page.route('**/api/v1/bookings', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const sent = route.request().postDataJSON()
    saved.push(sent)
    return sent.promo_code === 'ZIMA'
      ? route.fulfill({ status: 422, json: { detail: { code: 'promo_refused', reason: 'unavailable' } } })
      : route.fallback()
  })
  await page.goto(`/bookings/new?property_id=${propertyId}&check_in=${futureDate(30)}&check_out=${futureDate(32)}`)
  await page.locator('#create-guest-phone').fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
  await page.locator('#create-guest-name').fill('Promo Guest')
  const field = page.getByLabel('Promo code', { exact: true })
  await field.fill('zima')
  const price = page.locator('main aside')
  await expect(price.getByText('Day promo code ZIMA', { exact: true })).toBeVisible()
  await expect(price).toContainText('18,000')

  await page.getByRole('button', { name: 'Create Booking' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The promo code is no longer valid' })).toBeVisible()
  // The price is the one the booking can get: no row of the code, the full total, the code still typed.
  await expect(price.getByText('Day promo code ZIMA', { exact: true })).toHaveCount(0)
  await expect(price).toContainText('20,000')
  await expect(price).not.toContainText('18,000')
  await expect(field).toHaveValue('zima')

  // Another code is priced as typed.
  await field.fill('vesna')
  await expect(price.getByText('Day promo code VESNA', { exact: true })).toBeVisible()
  await expect(price).toContainText('18,000')

  // Back to the refused one, refused again; clearing it makes the booking at the full price.
  await field.fill('zima')
  await page.getByRole('button', { name: 'Create Booking' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The promo code is no longer valid' })).toBeVisible()
  await expect(price.getByText('Day promo code ZIMA', { exact: true })).toHaveCount(0)
  await field.fill('')
  await expect(page.getByRole('alert').filter({ hasText: 'The promo code is no longer valid' })).toHaveCount(0)
  await expect(price).toContainText('20,000')
  await page.getByRole('button', { name: 'Create Booking' }).click()
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}/)
  expect(saved.at(-1)?.promo_code).toBeUndefined()
})

test('the Mini App’s new booking, refused for a Day code, shows the full price and books nothing until the code changes', async ({ page, authTokens }) => {
  const flat = {
    property_id: '00000000-0000-0000-0000-0000000000b1', name: 'Studio by the park', internal_name: 'B1', rental_mode: 'daily',
    rooms: 1, beds: 1, max_guests: 2, bathrooms: 1, total_price: 36000, price_error: null, position: 1,
  }
  await page.route('**/api/v1/bookings/availability?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    route.fulfill({ json: { check_in: params.get('check_in'), check_out: params.get('check_out'), rental_mode: params.get('rental_mode'), items: [flat], busy: [] } })
  })
  await page.route('**/api/v1/guests?*', (route) => route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 50 } }))
  await page.route('**/api/v1/blacklist/check?*', (route) => route.fulfill({ json: { warned: false, message: '' } }))
  await page.route('**/api/v1/bookings/calculate-price', priceFor(1, 36000))
  await page.route('**/api/v1/bookings', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 422, json: { detail: { code: 'promo_refused', reason: 'unavailable' } } })
      : route.fallback(),
  )
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Show free' }).click()
  await page.getByRole('button', { name: /Studio by the park/ }).click()
  await page.getByLabel("Guest's phone").fill('+7 777 123 45 67')
  await page.getByLabel('Guest name').fill('Айгерим')
  await page.getByRole('button', { name: 'Next' }).click()
  const field = page.getByLabel('Promo code', { exact: true })
  await field.fill('zima')
  const row = page.getByText('Day promo code ZIMA', { exact: true })
  await expect(row.locator('..')).toContainText('−3,600 ₸')
  const book = (sum: string) => page.getByRole('button', { name: new RegExp(`Book · ${sum}`) })
  await book('32,400').click()

  await expect(page.getByText('The promo code is no longer valid')).toBeVisible()
  await expect(row).toHaveCount(0)
  await expect(book('36,000')).toBeDisabled()
  await expect(field).toHaveValue('zima')

  // Another code is priced as typed and can be booked again; so can none.
  await field.fill('vesna')
  await expect(page.getByText('Day promo code VESNA', { exact: true })).toBeVisible()
  await expect(book('32,400')).toBeEnabled()
  await field.fill('')
  await expect(page.getByText('The promo code is no longer valid')).toHaveCount(0)
  await expect(book('36,000')).toBeEnabled()
})
