import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import {
  createTestProperty,
  createTestPricing,
  createTestSeasonalPrice,
  createTestDiscountRule,
  API_BASE,
} from '../fixtures/test-data'
import { pricingCard, priceField } from '../fixtures/property-ui'

/** The row of a seasonal price or a discount rule: the list item with its text. */
function pricingRow(card: Locator, text: string | RegExp): Locator {
  return card.getByRole('listitem').filter({ hasText: text })
}

/** A day of the current month as the API writes it, and as the date picker shows it. */
function day(dayOfMonth: number): { iso: string; shown: string } {
  const now = new Date()
  const year = String(now.getFullYear())
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const date = String(dayOfMonth).padStart(2, '0')
  return { iso: `${year}-${month}-${date}`, shown: `${date}.${month}.${year}` }
}

/** Opens a date picker (it opens on the current month) and picks a day of that month. */
async function pickDay(page: Page, picker: Locator, dayOfMonth: number) {
  await picker.click()
  await page.locator(`[data-day="${day(dayOfMonth).iso}"] button`).click()
}

test.describe('Property Pricing - E2E', () => {
  let propertyIdsToCleanup: string[] = []

  test.afterEach(async ({ request }) => {
    for (const id of propertyIdsToCleanup) {
      try {
        await request.delete(`${API_BASE}/properties/${id}`)
      } catch {
        // best-effort
      }
    }
    propertyIdsToCleanup = []
  })

  async function createPropertyViaApi(
    request: import('@playwright/test').APIRequestContext,
  ) {
    const data = createTestProperty()
    const res = await request.post(`${API_BASE}/properties`, { data })
    const body = await res.json()
    propertyIdsToCleanup.push(body.id)
    return body
  }

  test('set base pricing configuration', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    const pricing = createTestPricing({ base_price: 130 })

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)

    // Fill pricing fields
    await priceField(card, 'Base Price').fill(String(pricing.base_price))
    // The weekend night is typed as a price; the server keeps the markup over the base.
    await priceField(card, 'Weekend night price').fill(String(pricing.base_price + pricing.weekend_markup))
    await priceField(card, 'Deposit for nightly stays').fill(String(pricing.default_deposit))
    await priceField(card, 'Base Guests').fill(String(pricing.base_guests))
    await priceField(card, 'Extra Adult Price').fill(String(pricing.extra_adult_price))
    await priceField(card, 'Extra Child Price').fill(String(pricing.extra_child_price))

    // Save pricing
    await card.getByRole('button', { name: 'Save Pricing' }).click()
    await expect(page.getByText('Pricing saved')).toBeVisible()

    // Every value reached the server
    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing`)).json()
    expect({
      base_price: Number(saved.base_price),
      weekend_markup: Number(saved.weekend_markup),
      default_deposit: Number(saved.default_deposit),
      base_guests: Number(saved.base_guests),
      extra_adult_price: Number(saved.extra_adult_price),
      extra_child_price: Number(saved.extra_child_price),
    }).toEqual({
      base_price: pricing.base_price,
      weekend_markup: pricing.weekend_markup,
      default_deposit: pricing.default_deposit,
      base_guests: pricing.base_guests,
      extra_adult_price: pricing.extra_adult_price,
      extra_child_price: pricing.extra_child_price,
    })
  })

  test('add seasonal prices with date ranges', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    const pricing = createTestPricing()
    const seasonal = createTestSeasonalPrice()

    // Set base pricing via API first
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: pricing,
    })

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)
    // The form is rebuilt when the saved pricing arrives and drops what was typed: wait for it
    await expect(priceField(card, 'Base Price')).toHaveValue(String(pricing.base_price))

    // Fill the seasonal price form: name, a date range from the pickers, price
    await card.getByRole('button', { name: 'Add season' }).click()
    await card.getByPlaceholder('E.g. New Year').fill(seasonal.name)
    await pickDay(page, card.getByRole('button', { name: 'Start date' }), 10)
    await pickDay(page, card.getByRole('button', { name: 'End date' }), 20)
    await priceField(card, 'Night price in season').fill(String(seasonal.price))
    await card.getByRole('button', { name: 'Add season' }).click()

    // The seasonal price appears with its dates and price
    await expect(page.getByText('Seasonal price added')).toBeVisible()
    const row = pricingRow(card, seasonal.name)
    await expect(row).toContainText(`${day(10).shown} – ${day(20).shown}`)
    await expect(row).toContainText(String(seasonal.price))

    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing/seasonal`)).json()
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ name: seasonal.name, start_date: day(10).iso, end_date: day(20).iso })
    expect(Number(saved[0].price)).toBe(seasonal.price)
  })

  test('add discount rules', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    const discount = createTestDiscountRule({ type: 'fixed', value: 500 })

    // Set base pricing via API
    const pricing = createTestPricing()
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: pricing,
    })

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)
    // The form is rebuilt when the saved pricing arrives and drops what was typed: wait for it
    await expect(priceField(card, 'Base Price')).toHaveValue(String(pricing.base_price))

    // Fill the discount form: min nights, type from the select, value
    await priceField(card, 'Min nights').fill(String(discount.min_nights))
    await card.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Fixed' }).click()
    await priceField(card, 'Value').fill(String(discount.value))
    await card.getByRole('button', { name: 'Add discount rule' }).click()

    // The rule appears
    await expect(page.getByText('Discount rule added')).toBeVisible()
    await expect(pricingRow(card, `${discount.min_nights}+ nights`)).toContainText(`${discount.value}`)

    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing/discounts`)).json()
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ min_nights: discount.min_nights, type: 'fixed' })
    expect(Number(saved[0].value)).toBe(discount.value)
  })

  test('delete seasonal price', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)

    // Set pricing with seasonal via API
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: createTestPricing(),
    })
    const seasonalRes = await request.post(
      `${API_BASE}/properties/${prop.id}/pricing/seasonal`,
      { data: createTestSeasonalPrice({ name: 'Delete-Me-Season' }) },
    )
    expect(seasonalRes.ok()).toBeTruthy()

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)

    await expect(card.getByText('Delete-Me-Season')).toBeVisible()

    // The bin asks first: a season's price is money. «Keep» leaves it as it was.
    await pricingRow(card, 'Delete-Me-Season').getByRole('button', { name: /^Delete/ }).click()
    const ask = page.getByRole('dialog', { name: 'Delete the season «Delete-Me-Season»?' })
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(ask).toBeHidden()
    await expect(card.getByText('Delete-Me-Season')).toBeVisible()
    await pricingRow(card, 'Delete-Me-Season').getByRole('button', { name: /^Delete/ }).click()
    await ask.getByRole('button', { name: 'Delete season' }).click()

    // Verify seasonal price is removed
    await expect(page.getByText('Seasonal price removed')).toBeVisible()
    await expect(card.getByText('Delete-Me-Season')).toHaveCount(0)
    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing/seasonal`)).json()
    expect(saved).toHaveLength(0)
  })

  test('delete discount rule', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)

    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: createTestPricing(),
    })
    await request.post(`${API_BASE}/properties/${prop.id}/pricing/discounts`, {
      data: createTestDiscountRule({ min_nights: 14, type: 'fixed', value: 25 }),
    })

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)

    // Find the discount row. Its bin asks first
    await expect(card.getByText('14+ nights')).toBeVisible()
    await pricingRow(card, '14+ nights').getByRole('button', { name: /^Delete/ }).click()
    await page.getByRole('dialog', { name: 'Delete the discount?' }).getByRole('button', { name: 'Delete discount' }).click()

    // Verify discount is removed
    await expect(page.getByText('Discount rule removed')).toBeVisible()
    await expect(card.getByText('14+ nights')).toHaveCount(0)
    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing/discounts`)).json()
    expect(saved).toHaveLength(0)
  })

  test('pricing displays correctly on property detail page', async ({
    page,
    request,
  }) => {
    const prop = await createPropertyViaApi(request)
    const pricing = createTestPricing({ base_price: 120, weekend_markup: 25 })

    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
      data: pricing,
    })
    await request.post(`${API_BASE}/properties/${prop.id}/pricing/seasonal`, {
      data: createTestSeasonalPrice({ name: 'Winter Prices', price: 80 }),
    })
    await request.post(`${API_BASE}/properties/${prop.id}/pricing/discounts`, {
      data: createTestDiscountRule({ min_nights: 7, type: 'percent', value: 10 }),
    })

    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)

    // Verify base pricing values are displayed (they are the values of the inputs)
    await expect(priceField(card, 'Base Price')).toHaveValue('120')
    await expect(priceField(card, 'Weekend night price')).toHaveValue('145')
    await expect(priceField(card, 'Deposit for nightly stays')).toHaveValue('50')

    // Verify seasonal price
    await expect(pricingRow(card, 'Winter Prices')).toContainText('80')

    // Verify discount
    await expect(pricingRow(card, '7+ nights')).toContainText('7+ nights: 10% off')
  })

  test('a failed save keeps "unsaved changes" and the button', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing({ base_price: 100 }) })
    await page.route(`**/api/v1/properties/${prop.id}/pricing`, (route) =>
      route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { detail: 'down' } }) : route.continue(),
    )
    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)
    await expect(priceField(card, 'Base Price')).toHaveValue('100')
    await priceField(card, 'Base Price').fill('250')
    await card.getByRole('button', { name: 'Save Pricing' }).click()
    await expect(card.getByText('Unsaved changes')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Save Pricing' })).toBeEnabled()
  })

  test('switching the way of letting keeps a price typed and not saved', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing({ base_price: 100 }) })
    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)
    await expect(priceField(card, 'Base Price')).toHaveValue('100')
    await priceField(card, 'Base Price').fill('250')
    await card.getByRole('radio', { name: /^By the night and the hour/ }).click()
    await page.getByRole('button', { name: 'Yes, change' }).click()
    await expect(page.getByText('Way of letting saved')).toBeVisible()
    await expect(priceField(card, 'Base Price')).toHaveValue('250')
  })

  test('a season is changed in place: one season, the new price', async ({ page, request }) => {
    const prop = await createPropertyViaApi(request)
    await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing() })
    await request.post(`${API_BASE}/properties/${prop.id}/pricing/seasonal`, {
      data: createTestSeasonalPrice({ name: 'Old-Season', price: 80 }),
    })
    await page.goto(`/properties/${prop.id}`)
    const card = pricingCard(page)
    await pricingRow(card, 'Old-Season').getByRole('button', { name: /^Edit/ }).click()
    await priceField(card, 'Night price in season').fill('95')
    await card.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Season updated')).toBeVisible()

    const saved = await (await request.get(`${API_BASE}/properties/${prop.id}/pricing/seasonal`)).json()
    expect(saved).toHaveLength(1)
    expect([saved[0].name, Number(saved[0].price)]).toEqual(['Old-Season', 95])
  })
  // The owner (9 Dec): a season for every property at once, each one its usual price plus a sum.
  test('a season for all properties adds the sum to each usual price and skips what it cannot', async ({ page, request }) => {
    const make = async (rental_mode: string, base_price?: number) => {
      const res = await request.post(`${API_BASE}/properties`, { data: { ...createTestProperty(), rental_mode } })
      const body = await res.json()
      propertyIdsToCleanup.push(body.id)
      if (base_price !== undefined) await request.put(`${API_BASE}/properties/${body.id}/pricing`, { data: { base_price } })
      return body.id as string
    }
    const here = await make('daily', 10000)
    const other = await make('both', 20000)
    const busy = await make('daily', 30000)
    await request.post(`${API_BASE}/properties/${busy}/pricing/seasonal`, {
      data: { name: 'Old', start_date: day(12).iso, end_date: day(14).iso, price: 33000 },
    })
    const hours = await make('hourly', 0)
    const unpriced = await make('daily')

    await page.goto(`/properties/${here}`)
    const card = pricingCard(page)
    await card.getByRole('button', { name: 'Add season' }).click()
    await card.getByPlaceholder('E.g. New Year').fill('New Year')
    await pickDay(page, card.getByRole('button', { name: 'Start date' }), 10)
    await pickDay(page, card.getByRole('button', { name: 'End date' }), 20)
    await card.getByRole('checkbox', { name: 'For all properties' }).check()
    await priceField(card, 'How much to add to the usual price').fill('5000')

    await expect(card.getByTestId(`season-flat-${here}`)).toContainText(/10,000 ₸.*15,000 ₸/)
    await expect(card.getByTestId(`season-flat-${other}`)).toContainText(/20,000 ₸.*25,000 ₸/)
    await expect(card.getByTestId(`season-flat-${busy}`)).toContainText('already has the season “Old”')
    await expect(card.getByTestId(`season-flat-${hours}`)).toContainText('by the hour')
    await expect(card.getByTestId(`season-flat-${unpriced}`)).toContainText('no usual price')

    await card.getByRole('button', { name: 'Add season to all' }).click()
    await expect(page.getByText('Season added to properties: 2')).toBeVisible()
    await expect(pricingRow(card, 'New Year')).toContainText('15,000')

    const seasons = async (id: string) =>
      ((await (await request.get(`${API_BASE}/properties/${id}/pricing/seasonal`)).json()) as { name: string; price: number; start_date: string; end_date: string }[])
        .map((season) => [season.name, Number(season.price), season.start_date, season.end_date])
    expect(await seasons(here)).toEqual([['New Year', 15000, day(10).iso, day(20).iso]])
    expect(await seasons(other)).toEqual([['New Year', 25000, day(10).iso, day(20).iso]])
    expect(await seasons(busy)).toEqual([['Old', 33000, day(12).iso, day(14).iso]])
    expect(await seasons(hours)).toEqual([])
  })
})
