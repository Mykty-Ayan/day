/**
 * A drag down closes the photo on the whole screen (the owner, 19 Dec), as in a phone's gallery:
 * past about 100 px it closes, a short one springs back, a sideways one turns the photos.
 * Real touches through the browser's own input, so the page's pointer events are the ones a phone sends.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, flatPagePath, API_BASE } from '../fixtures/test-data'

const PHOTOS = Array.from({ length: 4 }, (_, n) => `/favicon.svg?photo=${n + 1}`)
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
test.skip(({ browserName }) => browserName !== 'chromium', 'the touches go through the Chrome DevTools protocol, which WebKit has not')

async function openViewer(page: Page, request: import('@playwright/test').APIRequestContext) {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string
  await page.route(new RegExp(`/api/v1/public/stays/${code}(\\?|$)`), async (route) => {
    const stay = await (await route.fetch()).json()
    await route.fulfill({ json: { ...stay, photos: PHOTOS } })
  })
  await page.goto(await flatPagePath(request, code))
  await page.getByRole('region', { name: 'Photos' }).getByRole('button', { name: 'Photo 1 of 4' }).tap()
  const viewer = page.getByRole('dialog', { name: 'Photos' })
  await expect(viewer.getByText('1 / 4')).toBeVisible()
  return viewer
}

/** One finger from `from` to `to` in `steps` moves, then up (`hold` leaves it down). */
async function drag(page: Page, from: [number, number], to: [number, number], opts: { steps?: number; hold?: boolean } = {}) {
  const cdp = await page.context().newCDPSession(page)
  const steps = opts.steps ?? 8
  const at = (k: number) => ({ x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps, id: 1 })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] })
  for (let k = 1; k <= steps; k += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(k)] })
    await page.waitForTimeout(16)
  }
  if (!opts.hold) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  return cdp
}

test('a long drag down closes the photo and leaves the page where it was', async ({ page, request }) => {
  const viewer = await openViewer(page, request)
  const before = await page.evaluate(() => window.scrollY)
  await drag(page, [195, 300], [195, 560])
  await expect(viewer).toHaveCount(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
})

test('a short drag down springs back and the photo stays', async ({ page, request }) => {
  const viewer = await openViewer(page, request)
  await drag(page, [195, 300], [195, 340], { steps: 20 })
  await expect(viewer.getByText('1 / 4')).toBeVisible()
  await expect.poll(() => viewer.locator('div.flex.h-full.flex-col').evaluate((el) => (el as HTMLElement).style.transform)).toBe('')
})

test('a sideways swipe turns the photos and the viewer stays', async ({ page, request }) => {
  const viewer = await openViewer(page, request)
  await drag(page, [330, 400], [60, 400], { steps: 10 })
  await expect(viewer.getByText('2 / 4')).toBeVisible()
  await expect(viewer).toHaveCount(1)
})

test('a drag up does nothing', async ({ page, request }) => {
  const viewer = await openViewer(page, request)
  await drag(page, [195, 600], [195, 300])
  await expect(viewer.getByText('1 / 4')).toBeVisible()
})

test('the page pinch-zoomed: a drag down is not a swipe, and the browser may pinch', async ({ page, request }) => {
  const viewer = await openViewer(page, request)
  expect(await viewer.evaluate((el) => getComputedStyle(el).touchAction)).toBe('pan-x pinch-zoom')
  // A pinch cannot be sent here: the page's own report of the scale is faked, as the browser would raise it.
  await page.evaluate(() => {
    const view = window.visualViewport as VisualViewport
    Object.defineProperty(view, 'scale', { value: 2, configurable: true })
    view.dispatchEvent(new Event('resize'))
  })
  await expect.poll(() => viewer.evaluate((el) => getComputedStyle(el).touchAction)).toBe('auto')
  await drag(page, [195, 300], [195, 560])
  await expect(viewer.getByText('1 / 4')).toBeVisible()
})
