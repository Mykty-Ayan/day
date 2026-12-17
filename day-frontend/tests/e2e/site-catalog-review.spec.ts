/**
 * The host's «Сайт»: the catalogue box only asks. Under it the page says what Day answered:
 * waiting, in the catalogue, or refused with the reason. The server answers with the state
 * (pytest holds the moves); the stand approves at once, so the three states are served here.
 */

import { test, expect } from '../fixtures/e2e-auth'

const SITE = {
  slug: 'munar-review', title: 'Munar', tagline: null, about: null, logo_url: null, cover_url: null,
  accent_color: null, whatsapp: null, instagram: null, updated_at: '2026-12-17T10:00:00',
}

const BOX = /^(Show properties in Day's common catalogue)/

for (const [name, answer, shown] of [
  ['waiting', { in_catalog: true, catalog_review: 'pending', catalog_review_note: null }, ["Waiting for Day's check", /Until Day has checked/]],
  ['in the catalogue', { in_catalog: true, catalog_review: 'approved', catalog_review_note: null }, ['In the catalogue']],
  ['refused', { in_catalog: false, catalog_review: 'refused', catalog_review_note: 'No photos and no city' }, ['Day refused: No photos and no city', /tick the box again/]],
] as const) {
  test(`the box says what Day answered: ${name}`, async ({ page }) => {
    await page.route('**/api/v1/site', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: { ...SITE, ...answer } }) : route.continue(),
    )
    await page.goto('/site')
    const box = page.getByRole('checkbox', { name: BOX })
    await expect(box).toBeVisible()
    if (answer.in_catalog) await expect(box).toBeChecked()
    else await expect(box).not.toBeChecked()
    for (const text of shown) await expect(page.getByText(text)).toBeVisible()
  })
}

test('with no request and with a catalogue switched off by the owner, the box says nothing of Day', async ({ page }) => {
  let state: object = { in_catalog: false, catalog_review: 'none', catalog_review_note: null }
  await page.route('**/api/v1/site', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: { ...SITE, ...state } }) : route.continue(),
  )
  for (const next of [state, { in_catalog: false, catalog_review: 'approved', catalog_review_note: null }]) {
    state = next
    await page.goto('/site')
    await expect(page.getByRole('checkbox', { name: BOX })).not.toBeChecked()
    await expect(page.getByText(/^(Waiting for Day's check|In the catalogue)$|^Day refused/)).toHaveCount(0)
  }
})
