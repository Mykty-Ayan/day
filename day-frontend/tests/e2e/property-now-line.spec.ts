/**
 * The flat page's "Now / Next check-in / Occupancy" box keeps its place while the stays load.
 * Arriving later, it pushed the pencils below down: a tap on «Edit: Address» landed on empty space.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, API_BASE } from '../fixtures/test-data'

test('the now box takes its room before the stays come, so the pencils below do not move', async ({ page, request }) => {
  const prop = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  let answer: () => void = () => {}
  const answered = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/v1/bookings?**', async (route) => {
    await answered
    await route.continue()
  })
  // No site font: arriving between the two measures, it moves lines by a pixel or wraps a long name.
  await page.route('**/*.woff2*', (route) => route.abort())
  await page.goto(`/properties/${prop.id}`)

  const box = page.getByText('Next check-in').locator('xpath=../..')
  const pencil = page.getByRole('button', { name: 'Edit: Address' })
  await expect(box).toHaveAttribute('aria-busy', 'true')
  const waiting = { height: (await box.boundingBox())!.height, y: (await pencil.boundingBox())!.y }

  answer()
  await expect(box).not.toHaveAttribute('aria-busy', 'true')
  await expect(box.getByText('None', { exact: true })).toBeVisible()
  expect((await box.boundingBox())!.height).toBe(waiting.height)
  // WebKit rounds the lines above a pixel up or down; the box coming late moved the pencil by ~160.
  expect(Math.abs((await pencil.boundingBox())!.y - waiting.y)).toBeLessThan(3)
})

test('the flat page is drawn whole: nothing above the pencils comes after them', async ({ page, request }) => {
  // The owner's blocks, the prices and the guest link came one by one and moved the page under a tap.
  const prop = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.put(`${API_BASE}/properties/${prop.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  let answer: () => void = () => {}
  const answered = new Promise<void>((resolve) => (answer = resolve))
  const asked = page.waitForRequest(/\/pricing$/)
  await page.route(/\/auth\/me$|\/pricing$/, async (route) => {
    await answered
    await route.continue()
  })
  await page.goto(`/properties/${prop.id}`)
  await asked
  const pencil = page.getByRole('button', { name: 'Edit: Address' })
  // The flat itself has been read for long: the page still waits for the rest.
  await page.waitForTimeout(1000)
  await expect(pencil).toHaveCount(0)
  answer()
  await expect(pencil).toBeVisible()
  await expect(page.getByText('Next check-in')).toBeVisible({ timeout: 1 })
  await expect(page.getByRole('tab', { name: 'Closed dates' })).toBeVisible({ timeout: 1 })
})
