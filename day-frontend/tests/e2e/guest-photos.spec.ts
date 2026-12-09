/**
 * The photos of a flat's page for the guest (the owner, 9 Dec):
 * - on a computer they turn with arrows, on the page and on the whole screen;
 * - a swipe turns one photo, however fast: each photo stops the scroll;
 * - the board under the page shows every photo, not the first few.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, flatPagePath, API_BASE } from '../fixtures/test-data'

const PHOTOS = Array.from({ length: 10 }, (_, n) => `/favicon.svg?photo=${n + 1}`)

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
  await openFlat(page, request)
  const cover = page.getByRole('region', { name: 'Photos' })
  await cover.getByRole('button', { name: 'Photo 1 of 10' }).click()
  const viewer = page.getByRole('dialog', { name: 'Photos' })
  for (const scope of [cover, viewer]) {
    const stops = await scope.getByRole('img', { name: /^Photo \d+ of 10$/ }).evaluateAll((images) =>
      images.map((img) => getComputedStyle(img.closest('[data-photo]') ?? img).scrollSnapStop),
    )
    expect(stops).toHaveLength(10)
    expect(new Set(stops)).toEqual(new Set(['always']))
  }
})

test('the board under the page shows every photo', async ({ page, request }) => {
  await openFlat(page, request)
  // The first photo is the cover; the board holds the other nine.
  await expect(page.getByTestId('photo-board').getByRole('img')).toHaveCount(9)
})
