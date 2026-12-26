/**
 * The photos of a flat's page for the guest (the owner, 9 Dec):
 * - on a computer they turn with arrows, on the page and on the whole screen;
 * - a swipe turns one photo, however fast: each photo stops the scroll;
 * - the board under the page shows every photo, not the first few.
 * A laptop (11 Dec) lays the first photos out side by side; the strip that turns is a phone's
 * and a tablet's, so those checks take their widths.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, flatPagePath, API_BASE } from '../fixtures/test-data'

const PHOTOS = Array.from({ length: 10 }, (_, n) => `/favicon.svg?photo=${n + 1}`)
const PHONE = { width: 390, height: 844 }
// A tablet with a mouse: the strip, with arrows.
const TABLET = { width: 800, height: 1000 }
const LAPTOP = { width: 1280, height: 800 }

async function openFlat(page: Page, request: import('@playwright/test').APIRequestContext) {
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string
  await page.route(new RegExp(`/api/v1/public/stays/${code}(\\?|$)`), async (route) => {
    const stay = await (await route.fetch()).json()
    await route.fulfill({ json: { ...stay, photos: PHOTOS } })
  })
  await page.goto(await flatPagePath(request, code))
}

test('on a computer the photos turn with arrows, on the page and on the whole screen', { tag: '@desktop' }, async ({ page, request }) => {
  await page.setViewportSize(TABLET)
  await openFlat(page, request)
  const cover = page.getByRole('region', { name: 'Photos' })
  await expect(cover.getByRole('button', { name: 'Previous photo' })).toHaveCount(0)
  await cover.getByRole('button', { name: 'Next photo' }).click()
  await expect(cover.getByText('2 / 10')).toBeAttached()
  await cover.getByRole('button', { name: 'Previous photo' }).click()
  await expect(cover.getByText('1 / 10')).toBeAttached()

  await cover.getByRole('button', { name: 'Photo 1 of 10' }).click()
  const viewer = page.getByRole('dialog', { name: 'Photos' })
  await expect(viewer.getByText('1 / 10')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(viewer.getByText('2 / 10')).toBeVisible()
  await viewer.getByRole('button', { name: 'Next photo' }).click()
  await expect(viewer.getByText('3 / 10')).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(viewer.getByText('2 / 10')).toBeVisible()
  // The last photo has no next one.
  for (let n = 0; n < 8; n += 1) await page.keyboard.press('ArrowRight')
  await expect(viewer.getByText('10 / 10')).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Next photo' })).toHaveCount(0)
})

test('a swipe turns one photo: every photo stops the scroll', async ({ page, request }) => {
  await page.setViewportSize(PHONE)
  await openFlat(page, request)
  const cover = page.getByRole('region', { name: 'Photos' })
  const viewer = page.getByRole('dialog', { name: 'Photos' })
  // The cover first: with the viewer open the page under it is hidden from the accessibility tree.
  await expect(cover.getByRole('button', { name: 'Photo 1 of 10' })).toBeVisible()
  for (const scope of [cover, viewer]) {
    if (scope === viewer) await cover.getByRole('button', { name: 'Photo 1 of 10' }).click()
    const stops = await scope.getByRole('img', { name: /^Photo \d+ of 10$/ }).evaluateAll((images) =>
      images.map((img) => getComputedStyle(img.closest('[data-photo]') ?? img).scrollSnapStop),
    )
    expect(stops).toHaveLength(10)
    expect(new Set(stops)).toEqual(new Set(['always']))
  }
})

test('the photos after the dates show the next few, and a button opens them all', async ({ page, request }) => {
  await page.setViewportSize(PHONE)
  await openFlat(page, request)
  // The first photo is the cover; the next four stand before the flat's details, each in its place before it loads.
  const board = page.getByTestId('photo-board')
  await expect(board.getByRole('img')).toHaveCount(4)
  expect((await board.boundingBox())!.y).toBeLessThan((await page.locator('main .guest-rise').first().boundingBox())!.y)
  await board.getByRole('button', { name: 'All photos · 10' }).click()
  const gallery = page.getByRole('dialog', { name: 'Photos' })
  await expect(gallery.getByRole('img')).toHaveCount(10)
  await page.keyboard.press('Escape')
  await expect(gallery).toHaveCount(0)
  // A laptop shows five on top, side by side, and the button for the rest there. A tap opens the one tapped.
  await page.setViewportSize(LAPTOP)
  const top = page.getByRole('region', { name: 'Photos' })
  await expect(top.getByRole('img')).toHaveCount(5)
  await expect(board).toHaveCount(0)
  await top.getByRole('button', { name: 'Photo 3 of 10' }).click()
  await expect(page.getByRole('dialog', { name: 'Photos' }).getByText('3 / 10')).toBeVisible()
})

test('on a laptop the dates and the step to book stand in a column by the flat', { tag: '@desktop' }, async ({ page, request }) => {
  await page.setViewportSize(LAPTOP)
  await openFlat(page, request)
  // The column stays on screen as the guest reads the flat.
  await expect(page.getByRole('complementary')).toHaveCount(1)
  expect(await page.getByRole('complementary').evaluate((el) => getComputedStyle(el).position)).toBe('sticky')
  // A phone has no side column: the bar floats at the foot of the screen.
  await page.setViewportSize(PHONE)
  await expect(page.getByRole('complementary')).toHaveCount(0)
})
