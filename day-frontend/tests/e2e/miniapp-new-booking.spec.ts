/**
 * A new booking from home, steps 1 and 2 over the whole screen: the dates are
 * tapped in a month calendar (check-in, then check-out), the start by the hour
 * in a grid of hours and minutes with a tariff chip, and only then is every flat
 * listed: the free ones with a price, the busy ones with when they free.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { futureDate } from '../fixtures/test-data'

const FLAT = {
  property_id: '00000000-0000-0000-0000-0000000000b1',
  name: 'Studio by the park',
  internal_name: 'B1',
  rental_mode: 'daily',
  rooms: 1,
  beds: 1,
  max_guests: 2,
  bathrooms: 1,
  total_price: 36000,
  price_error: null,
}

const BUSY = {
  property_id: '00000000-0000-0000-0000-0000000000b2',
  name: 'Family flat',
  internal_name: 'A4',
  position: 0,
  busy_until: '2030-12-07T12:00:00',
}

/** Answers every availability question with one free flat and one busy, and keeps what was asked. */
async function freeFlat(page: Page): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = []
  await page.route('**/api/v1/bookings/availability?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    asked.push(params)
    const hourly = params.get('rental_mode') === 'hourly'
    const hours = (Date.parse(params.get('check_out')!) - Date.parse(params.get('check_in')!)) / 3_600_000
    const flat = hourly ? { ...FLAT, tariff: hours === 3 ? '3h' : '6h', total_price: hours === 3 ? 9000 : 15000, deposit: 5000 } : FLAT
    route.fulfill({
      json: {
        check_in: params.get('check_in'),
        check_out: params.get('check_out'),
        rental_mode: params.get('rental_mode'),
        items: [{ ...flat, position: 1 }],
        busy: params.get('include_busy') ? [BUSY] : [],
      },
    })
  })
  return asked
}

/** Taps a day, turning the month forward until it is shown. */
async function tapDay(page: Page, iso: string) {
  const date = new Date(`${iso}T12:00:00`)
  const label = date.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'long' })
  const day = page.getByRole('button', { name: new RegExp(`^${label}`) })
  for (let turns = 0; turns < 2 && !(await day.isVisible()); turns += 1) {
    await page.getByRole('button', { name: 'Next month' }).click()
  }
  await day.click()
}

test('nights: check-in, then check-out, then the free flats for exactly those dates', async ({ page, authTokens }) => {
  const asked = await freeFlat(page)
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await expect(page.getByText('Step 1 of 4 · when')).toBeVisible()

  const [from, to] = [futureDate(3), futureDate(5)]
  await tapDay(page, from)
  await expect(page.getByText('Now tap the check-out day')).toBeVisible()
  // No stay yet: nothing to look up.
  await expect(page.getByRole('button', { name: 'Show free' })).toBeDisabled()
  await tapDay(page, to)
  // Under the days and in the line below them, as in the mockup.
  await expect(page.getByText(/ → .* · 2 nights$/)).toHaveCount(2)

  await page.getByRole('button', { name: 'Show free' }).click()
  const step2 = page.getByRole('dialog', { name: 'New booking' })
  await expect(step2.getByText('Step 2 of 4 · which property')).toBeVisible()
  await expect(step2.getByText(/· 2 nights · 1 of 2 free$/)).toBeVisible()
  // In the company's order: the busy flat first, greyed, with when it frees.
  const busyRow = step2.locator('div').filter({ hasText: /^A4Family flatbusy until Dec 7$/ })
  await expect(busyRow).toBeVisible()
  await expect(busyRow.getByRole('button')).toHaveCount(0)
  await expect(step2.getByRole('button', { name: /Studio by the park.*18,000 ₸ a night.*36,000 ₸/ })).toBeVisible()
  const last = asked.at(-1)!
  expect([last.get('check_in'), last.get('check_out'), last.get('rental_mode'), last.get('include_busy')]).toEqual([
    from,
    to,
    'daily',
    'true',
  ])

  // The back arrow goes back to the calendar.
  await step2.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByText('Step 1 of 4 · when')).toBeVisible()
})

test('hours: a day, then the start from the grid of hours and minutes', async ({ page, authTokens }) => {
  const asked = await freeFlat(page)
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Hours', exact: true }).click()

  const day = futureDate(2)
  await tapDay(page, day)
  await page.getByRole('button', { name: '15', exact: true }).click()
  await page.getByRole('button', { name: ':30', exact: true }).click()
  await expect(page.getByText(/^15:30\s*→ 18:30$/)).toBeVisible()
  // Every flat sells three hours for the same: the chip says how much.
  await expect(page.getByRole('button', { name: '3 hours · 9,000 ₸' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '6 hours · 15,000 ₸' }).click()
  await expect(page.getByText(/^15:30\s*→ 21:30$/)).toBeVisible()
  await page.getByRole('button', { name: 'Show free' }).click()

  await expect(page.getByRole('button', { name: /Studio by the park.*deposit 5,000 ₸.*15,000 ₸/ })).toBeVisible()
  const last = asked.at(-1)!
  expect([last.get('check_in'), last.get('check_out'), last.get('rental_mode')]).toEqual([
    `${day}T15:30:00`,
    `${day}T21:30:00`,
    'hourly',
  ])
})

test('guest and check: a known guest by phone, the lines to check, then "Booking made" and the link', async ({
  page,
  authTokens,
}) => {
  await freeFlat(page)
  const sent: { body: Record<string, unknown>; key: string | null }[] = []
  await page.route('**/api/v1/guests?*', (route) =>
    route.fulfill({
      json: { items: [{ id: 'g1', company_id: 'c', name: 'Мадина Т.', phone: '+77771234567', email: '', notes: '', created_at: '', updated_at: '', bookings_count: 3 }], total: 1, offset: 0, limit: 50 },
    }),
  )
  await page.route('**/api/v1/blacklist/check?*', (route) => route.fulfill({ json: { warned: false, message: '' } }))
  await page.route('**/api/v1/bookings/calculate-price', (route) => {
    const adults = route.request().postDataJSON().adults_count
    route.fulfill({ json: { nights: 1, hours: 0, unit_label: 'night', base_total: 0, weekend_surcharge: 0, seasonal_adjustment: 0, extra_guest_surcharge: 0, total: adults === 3 ? 40000 : 36000 } })
  })
  await page.route('**/api/v1/bookings', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.push({ body: route.request().postDataJSON(), key: route.request().headers()['idempotency-key'] ?? null })
    route.fulfill({
      status: 201,
      json: {
        ...route.request().postDataJSON(), id: 'b-new', status: 'confirmed', guest_name: 'Мадина Т.', guest_phone: '+77771234567',
        total_price: 40000, paid_amount: 0, guest_url: 'https://day.example/g/abc',
      },
    })
  })
  await page.addInitScript(() => {
    ;(window as unknown as { opened: string[] }).opened = []
    window.open = (url?: string | URL) => {
      ;(window as unknown as { opened: string[] }).opened.push(String(url))
      return null
    }
  })
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Show free' }).click()
  await page.getByRole('button', { name: /Studio by the park/ }).click()

  await expect(page.getByText('Step 3 of 4 · guest')).toBeVisible()
  const next = page.getByRole('button', { name: 'Next' })
  await expect(next).toBeDisabled()
  await page.getByLabel("Guest's phone").fill('+7 777 123 45 67')
  // A known number: no name to type, the booking goes under the name on file.
  await expect(page.getByText('A known guest: Мадина Т., 3 bookings. The booking goes under this name.')).toBeVisible()
  await expect(page.getByLabel('Guest name')).toHaveCount(0)
  // The flat takes two: "more" stops there.
  await expect(page.getByRole('button', { name: 'More guests' })).toBeDisabled()
  await page.getByRole('button', { name: 'Airbnb' }).click()
  await next.click()

  await expect(page.getByText('Step 4 of 4 · check')).toBeVisible()
  for (const [label, value] of [
    ['Property', 'B1 · Studio by the park'],
    ['Guest', 'Мадина Т., +7 777 123 45 67'],
    ['Guests', '2'],
    ['Source', 'Airbnb'],
    ['Price', '36,000 ₸'],
    ['Deposit', '0 ₸'],
  ]) {
    await expect(page.getByText(label, { exact: true }).locator('..')).toContainText(value)
  }
  // "Guest ›" goes back to step 3.
  await page.getByRole('button', { name: 'Change the guest' }).click()
  await expect(page.getByText('Step 3 of 4 · guest')).toBeVisible()
  await page.getByRole('button', { name: 'Fewer guests' }).click()
  await next.click()
  await page.getByRole('button', { name: 'Book · 36,000 ₸' }).click()

  const made = page.getByRole('dialog', { name: 'Booking made' })
  await expect(made).toBeVisible()
  await expect(made.getByText(/^Мадина Т\. · B1\s+.* · 1 night\s+40,000 ₸$/)).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(sent[0].key).toBeTruthy()
  expect(sent[0].body).toMatchObject({ guest_name: 'Мадина Т.', guest_phone: '+77771234567', source: 'airbnb', adults_count: 1 })
  expect(sent[0].body.expires_at).toBeUndefined()

  await made.getByRole('button', { name: 'Send the guest the link' }).click()
  await expect(page.getByRole('dialog', { name: 'WhatsApp opened' })).toBeVisible()
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened)
  expect(opened).toHaveLength(1)
  expect(opened[0]).toContain('https://wa.me/77771234567?text=')
  expect(decodeURIComponent(opened[0])).toContain('https://day.example/g/abc')
})

test('check: a promo code the price takes shows its discount and goes with the booking', async ({ page, authTokens }) => {
  await freeFlat(page)
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/v1/guests?*', (route) => route.fulfill({ json: { items: [], total: 0, offset: 0, limit: 50 } }))
  await page.route('**/api/v1/blacklist/check?*', (route) => route.fulfill({ json: { warned: false, message: '' } }))
  await page.route('**/api/v1/bookings/calculate-price', (route) => {
    const taken = route.request().postDataJSON().promo_code === 'LETO'
    route.fulfill({
      json: {
        nights: 1, hours: 0, unit_label: 'night', base_total: 36000, weekend_surcharge: 0, seasonal_adjustment: 0,
        extra_guest_surcharge: 0, discount_amount: taken ? 3600 : 0, total: taken ? 32400 : 36000,
        promo_discount: taken ? 3600 : 0, promo_refusal: null, promo_min_nights: null,
      },
    })
  })
  await page.route('**/api/v1/bookings', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.push(route.request().postDataJSON())
    route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), id: 'b-new', status: 'confirmed', total_price: 32400, paid_amount: 0 } })
  })
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Show free' }).click()
  await page.getByRole('button', { name: /Studio by the park/ }).click()
  await page.getByLabel("Guest's phone").fill('+7 777 123 45 67')
  await page.getByLabel('Guest name').fill('Айгерим')
  await page.getByRole('button', { name: 'Next' }).click()

  await page.getByLabel('Promo code', { exact: true }).fill('leto')
  await expect(page.getByText('Promo code LETO', { exact: true }).locator('..')).toContainText('−3,600 ₸')
  await page.getByRole('button', { name: 'Book · 32,400 ₸' }).click()
  await expect(page.getByRole('dialog', { name: 'Booking made' })).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(sent[0].promo_code).toBe('LETO')
})
