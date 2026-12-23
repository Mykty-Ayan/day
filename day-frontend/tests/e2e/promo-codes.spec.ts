/**
 * Promo codes: the owner adds one in a panel, sees it in the list with its discount and conditions,
 * is told when a code is taken (a switched-off one too), changes it and switches it off and on.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { API_BASE, createTestPricing, createTestProperty, futureDate } from '../fixtures/test-data'

test('a promo code is added, refused as taken, changed, switched off and on again', async ({ page, request }) => {
  await page.goto('/promo-codes')
  await expect(page.getByRole('heading', { name: 'Promo codes', exact: true })).toBeVisible()
  await expect(page.getByText('No promo codes yet')).toBeVisible()

  await page.getByRole('button', { name: 'Add promo code' }).click()
  const panel = page.getByRole('dialog', { name: 'New promo code' })
  // Wrong fields are named at once, each at its own place; nothing is sent.
  await panel.locator('#promo-code').fill('a b')
  await panel.locator('#promo-value').fill('70')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.locator('#promo-code')).toHaveAttribute('aria-invalid', 'true')
  await expect(panel.getByRole('alert').filter({ hasText: '3 to 32 characters' })).toBeVisible()
  await expect(panel.getByRole('alert').filter({ hasText: 'percent above 0' })).toBeVisible()
  expect(await (await request.get(`${API_BASE}/promo-codes`)).json()).toEqual([])

  // 70 % does not become a sum of 70: the other kind of discount starts empty.
  await panel.getByRole('radio', { name: 'Sum' }).click()
  await expect(panel.locator('#promo-value')).toHaveValue('')
  await panel.getByRole('radio', { name: 'Percent' }).click()

  await panel.locator('#promo-code').fill('leto')
  await panel.locator('#promo-value').fill('10')
  await panel.locator('#promo-once').click()
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel).toHaveCount(0)
  const row = page.getByRole('button', { name: /LETO/ })
  await expect(row).toContainText('−10 %')
  await expect(row).toContainText('One booking per guest')

  // The same code again: said at the code field, and what was typed stays.
  await page.getByRole('button', { name: 'Add promo code' }).click()
  const again = page.getByRole('dialog', { name: 'New promo code' })
  await again.locator('#promo-code').fill('LETO')
  await again.locator('#promo-value').fill('15')
  await again.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(again.getByRole('alert')).toContainText('already exists')
  await expect(again.locator('#promo-code')).toHaveAttribute('aria-invalid', 'true')
  await expect(again.locator('#promo-value')).toHaveValue('15')
  await again.getByRole('button', { name: 'Close' }).click()

  // A sum code, changed from a sum to a percent: the sum is cleared.
  await request.post(`${API_BASE}/promo-codes`, { data: { code: 'SEZON', discount_fixed: '5000', min_nights: 3 } })
  await page.reload()
  const sum = page.getByRole('button', { name: /SEZON/ })
  await expect(sum).toContainText('−5,000')
  await expect(sum).toContainText('From 3 nights')
  await sum.click()
  const details = page.getByRole('dialog', { name: 'SEZON' })
  await expect(details.locator('#promo-code')).toHaveAttribute('readonly', '')
  await details.getByRole('radio', { name: 'Percent' }).click()
  await details.locator('#promo-value').fill('20')
  await details.getByRole('button', { name: 'Save' }).click()
  await expect(details).toHaveCount(0)
  await expect(sum).toContainText('−20 %')

  // Switched off, a code moves to its own section and its name stays taken.
  await row.click()
  await page.getByRole('dialog', { name: 'LETO' }).getByRole('button', { name: 'Switch off' }).click()
  const off = page.getByRole('region', { name: 'Switched off' })
  await expect(off.getByRole('button', { name: /LETO/ })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Add promo code' }).click()
  const taken = page.getByRole('dialog', { name: 'New promo code' })
  await taken.locator('#promo-code').fill('leto')
  await taken.locator('#promo-value').fill('5')
  await taken.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(taken.getByRole('alert')).toContainText('switch it on again')
  // The panel was scrolled down to the button: the sentence is brought into view and the field has the focus.
  await expect(taken.getByRole('alert')).toBeInViewport()
  await expect(taken.locator('#promo-code')).toBeFocused()
  await taken.getByRole('button', { name: 'Close' }).click()

  await off.getByRole('button', { name: /LETO/ }).click()
  await page.getByRole('dialog', { name: 'LETO' }).getByRole('button', { name: 'Switch on' }).click()
  await expect(page.getByRole('region', { name: 'Switched off' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /LETO/ })).toBeVisible()
})

test('a code whose last day to book has passed is marked as expired', async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/promo-codes`, {
    data: { code: 'OLDSPRING', discount_percent: '15', book_until: '2020-04-30' },
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  await page.goto('/promo-codes')
  const row = page.getByRole('button', { name: /OLDSPRING/ })
  await expect(row).toContainText('Expired')
  await expect(row).toContainText('Book by Apr 30, 2020')
})

test('a date picker on a Russian screen names its arrows in Russian', async ({ page }) => {
  // The fixture starts in English; this switches before the page loads.
  await page.addInitScript(() => localStorage.setItem('language', 'ru'))
  await page.goto('/promo-codes')
  await page.getByRole('button', { name: 'Добавить промокод' }).click()
  await page.locator('#promo-book-until').click()
  await expect(page.getByRole('button', { name: 'Перейти к следующему месяцу' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Перейти к предыдущему месяцу' })).toBeVisible()
})

/** An active object at 10 000 a night with nothing on top, and a code LETO of 10 % for at most 20 bookings. */
async function objectAndCode(request: import('@playwright/test').APIRequestContext, code: Record<string, unknown> = {}) {
  const made = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  expect(made.ok(), await made.text()).toBeTruthy()
  const prop = await made.json()
  expect((await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })).ok()).toBeTruthy()
  const pricing = await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
    data: createTestPricing({ base_price: 10000, weekend_markup: 0 }),
  })
  expect(pricing.ok(), await pricing.text()).toBeTruthy()
  const promo = await request.post(`${API_BASE}/promo-codes`, {
    data: { code: 'LETO', discount_percent: '10', max_uses: 20, ...code },
  })
  expect(promo.ok(), await promo.text()).toBeTruthy()
  return prop.id as string
}

async function openForm(page: import('@playwright/test').Page, propertyId: string) {
  await page.goto(`/bookings/new?property_id=${propertyId}&check_in=${futureDate(30)}&check_out=${futureDate(32)}`)
  await page.locator('#create-guest-phone').fill(`+1555${Math.floor(Math.random() * 9000000 + 1000000)}`)
  await page.locator('#create-guest-name').fill('Promo Guest')
}

test('a booking made by hand with a code is saved at the discounted price, says so, and the code counts it', async ({
  page,
  request,
}) => {
  const propertyId = await objectAndCode(request)
  await openForm(page, propertyId)
  await page.getByLabel('Promo code', { exact: true }).fill('leto')
  const price = page.locator('main aside')
  await expect(price.getByText('Promo code LETO', { exact: true }).locator('..')).toContainText('−2,000')
  await expect(price).toContainText('18,000')

  await page.getByRole('button', { name: 'Create Booking' }).click()
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}/)
  const id = new URL(page.url()).pathname.split('/').pop() as string
  const saved = (await (await request.get(`${API_BASE}/bookings/${id}`)).json()).booking
  expect([saved.promo_code, Number(saved.promo_discount), Number(saved.total_price)]).toEqual(['LETO', 2000, 18000])
  await expect(page.getByText('Promo code LETO', { exact: true }).first().locator('..')).toContainText('−2,000')

  await page.goto('/promo-codes')
  await expect(page.getByRole('button', { name: /LETO/ })).toContainText('1 of 20 bookings')
})

test('a code takes nothing off calendar prices until its switch is on', async ({ page, request }) => {
  const propertyId = await objectAndCode(request)
  // New Year: both nights priced by hand.
  const priced = await request.put(`${API_BASE}/properties/${propertyId}/day-prices`, {
    data: { start_date: futureDate(30), end_date: futureDate(32), price: 50000 },
  })
  expect(priced.ok(), await priced.text()).toBeTruthy()

  await page.goto('/promo-codes')
  const row = page.getByRole('button', { name: /LETO/ })
  await expect(row).not.toContainText('Calendar prices too')
  await row.click()
  const panel = page.getByRole('dialog', { name: 'LETO' })
  const calendar = panel.getByRole('checkbox', { name: 'Discount on calendar prices too' })
  await expect(calendar).not.toBeChecked()
  await calendar.click()
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(panel).toHaveCount(0)
  await expect(row).toContainText('Calendar prices too')

  await openForm(page, propertyId)
  await page.getByLabel('Promo code', { exact: true }).fill('leto')
  const price = page.locator('main aside')
  await expect(price.getByText('Promo code LETO', { exact: true }).locator('..')).toContainText('−10,000')
  await expect(price).toContainText('90,000')
})

test('a code the stay does not meet is said at the field and the booking is not saved', async ({ page, request }) => {
  const propertyId = await objectAndCode(request, { min_nights: 3 })
  await openForm(page, propertyId)
  const field = page.getByLabel('Promo code', { exact: true })
  await field.fill('leto')
  await expect(page.getByRole('alert').filter({ hasText: 'The code needs at least 3 nights' })).toBeVisible()

  await page.getByRole('button', { name: 'Create Booking' }).click()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(/\/bookings\/new/)
  expect((await (await request.get(`${API_BASE}/bookings`)).json()).total).toBe(0)
})
