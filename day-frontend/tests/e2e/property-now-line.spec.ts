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
  await page.goto(`/properties/${prop.id}`)

  const box = page.getByText('Next check-in').locator('xpath=../..')
  const pencil = page.getByRole('button', { name: 'Edit: Address' })
  await expect(box).toHaveAttribute('aria-busy', 'true')
  const waiting = [(await box.boundingBox())?.height, (await pencil.boundingBox())?.y]

  answer()
  await expect(box).not.toHaveAttribute('aria-busy', 'true')
  await expect(box.getByText('None', { exact: true })).toBeVisible()
  expect([(await box.boundingBox())?.height, (await pencil.boundingBox())?.y]).toEqual(waiting)
})
