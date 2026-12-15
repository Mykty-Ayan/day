/**
 * The cabinet's bookings and objects, from the interface audit of 13 Dec:
 * - after a booking is cancelled the focus stays in the booking, not on the page's start;
 * - the phone's «More» menu holds the keyboard and Escape closes it;
 * - an object's hourly prices are named («3 hours»), not shown as raw keys.
 */
import { test, expect } from '../fixtures/e2e-auth'
import { createTestBooking, createTestPricing, createTestProperty, API_BASE } from '../fixtures/test-data'

test('after a cancel the focus stays by the booking’s buttons, not on the page’s start', async ({ page, request }) => {
  const prop = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })
  await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing() })
  const booked = await request.post(`${API_BASE}/bookings`, { data: createTestBooking(prop.id) })
  expect(booked.ok(), await booked.text()).toBeTruthy()
  const booking = await booked.json()

  await page.goto(`/bookings/${booking.id}`)
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Cancelled').first()).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
})

test('the phone’s «More» menu keeps the focus and closes on Escape', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit, as Safari by default, tabs to fields only: buttons and links are skipped')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/bookings')
  const opener = page.getByRole('navigation').getByRole('button', { name: 'More' })
  await opener.click()
  const menu = page.getByRole('dialog', { name: 'More' })
  await expect(menu).toBeVisible()
  for (let n = 0; n < 15; n += 1) {
    await page.keyboard.press('Tab')
    expect(await menu.evaluate((el) => el.contains(document.activeElement)), `Tab ${n + 1} left the menu`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('an object’s hourly prices are named', async ({ page, request }) => {
  const prop = await (
    await request.post(`${API_BASE}/properties`, { data: { ...createTestProperty(), rental_mode: 'both' } })
  ).json()
  await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
    data: { ...createTestPricing(), price_3h: 8000, price_6h: 12000, price_night: 15000 },
  })
  await page.goto(`/properties/${prop.id}`)
  await expect(page.getByText(/3 hours 8[\s,.]?000/)).toBeVisible()
  await expect(page.getByText('guest.tariff_', { exact: false })).toHaveCount(0)
})
