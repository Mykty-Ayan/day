/**
 * The small things left from the interface audit of 13 Dec:
 * - the chessboard's nights are one Tab stop, the arrows walk them (644 stops before);
 * - a disabled «Start import» says why;
 * - the cleaner's labels are 12px, not 10px capitals;
 * - on a new booking the «All bookings» tab is not «this page», and the way back is a link;
 * - the today rings' legend is a well-formed list of terms and values.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { API_BASE, createTestProperty } from '../fixtures/test-data'

test('the chessboard is one Tab stop; the arrows walk its nights', async ({ page, request }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/properties/gantt')
    // A night's cell is the button that can be marked (aria-pressed).
    const nights = page.locator('button[aria-pressed]')
    await expect(nights.first()).toBeAttached()
    expect(await nights.evaluateAll((all) => all.filter((b) => (b as HTMLElement).tabIndex >= 0).length)).toBe(1)

    const stop = nights.and(page.locator('[tabindex="0"]'))
    await stop.focus()
    const before = await stop.getAttribute('aria-label')
    await page.keyboard.press('ArrowRight')
    const focused = page.locator('button[aria-pressed]:focus')
    await expect(focused).toHaveCount(1)
    expect(await focused.getAttribute('aria-label')).not.toBe(before)
    await page.keyboard.press('Home')
    await expect(page.locator('button[aria-pressed]:focus')).toHaveCount(1)
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('a disabled «Start import» says why', async ({ page }) => {
  await page.goto('/ai-import')
  const start = page.getByRole('button', { name: 'Start Import' })
  await expect(start).toBeDisabled()
  await expect(start).toHaveAccessibleDescription(/https:\/\//)
  await page.getByLabel('Property URL').fill('https://www.airbnb.com/rooms/1')
  await expect(start).toBeEnabled()
})

test("the cleaner's labels are not under 12px", async ({ page }) => {
  await page.goto('/cleaner')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const tiny = await page.evaluate(() =>
    // The cleaner's screen has no <main>: the whole page, the shown text only.
    [...document.querySelectorAll('body *')]
      .filter((el) => (el as HTMLElement).offsetParent && el.childElementCount === 0 && el.textContent?.trim())
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12)
      .map((el) => el.textContent!.trim()),
  )
  expect(tiny).toEqual([])
})

test('a new booking: no tab claims to be the page, the way back is a link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/bookings/new')
  await expect(page.getByRole('heading', { name: 'New Booking', level: 1 })).toBeVisible()
  const page_ = page.locator('nav [aria-current="page"]')
  await expect(page_).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Back to bookings' })).toHaveAttribute('href', '/bookings')

  await page.goto('/bookings')
  await expect(page.locator('nav [aria-current="page"]', { hasText: 'All bookings' })).toHaveCount(1)
})

test("the today rings' legend holds only terms and values", async ({ page }) => {
  await page.goto('/bookings/today')
  const lists = page.locator('dl')
  await expect(lists.first()).toBeVisible()
  const stray = await lists.evaluateAll((all) =>
    all.flatMap((dl) =>
      [...dl.children].flatMap((group) =>
        group.tagName === 'DIV' ? [...group.children].filter((c) => !['DT', 'DD'].includes(c.tagName)).map((c) => c.tagName) : [],
      ),
    ),
  )
  expect(stray).toEqual([])
})
