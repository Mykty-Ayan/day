/** Day's colours on the guest pages: a pressed button darkens in the page's own colour, and the sun marks a
 *  confirmed booking (the owner's palette, 26 Dec 2026). */

import { test, expect, type Locator } from '@playwright/test'
import { GUEST_CODE, panelAnswer, stubGuestPages } from '../fixtures/guest-pages'

// A phone: the flat's booking button is in the bar at the bottom only there.
test.use({ viewport: { width: 390, height: 844 } })

const colour = (what: Locator) => what.evaluate((e) => getComputedStyle(e).backgroundColor)

test("a pressed button of Day's page turns to the dark violet; of a host's, to a shade of the host's colour", async ({ page }) => {
  await stubGuestPages(page, { language: 'en' })
  await page.goto('/')
  const search = page.getByRole('button', { name: 'Show free flats' })
  await expect.poll(() => colour(search)).toBe('rgb(116, 70, 196)')
  await search.hover()
  await page.mouse.down()
  await expect.poll(() => colour(search)).toBe('rgb(101, 48, 143)')
  await page.mouse.move(1, 1)
  await page.mouse.up()

  await page.goto('/altyn/ab12cd3')
  const pick = page.locator('.z-sticky button').last()
  await expect.poll(() => colour(pick)).toBe('rgb(4, 120, 87)')
  await pick.hover()
  await page.mouse.down()
  // The browser says a mix in oklab: only that it is no longer the plain colour, nor Day's.
  await expect.poll(() => colour(pick)).toMatch(/^oklab/)
  await page.mouse.move(1, 1)
  await page.mouse.up()
})

test('the sun is on a confirmed booking, and not on one that waits for its deposit', async ({ page }) => {
  await stubGuestPages(page, { language: 'en' })
  await page.goto(`/g/${GUEST_CODE}`)
  await expect.poll(() => colour(page.getByText('Booking confirmed', { exact: true }))).toBe('rgb(255, 200, 61)')

  const waiting = panelAnswer(3) as { booking: object }
  await stubGuestPages(page, { language: 'en', panel: { ...waiting, booking: { ...waiting.booking, status: 'pending', paid: 0, remaining: 3750000 } } })
  await page.reload()
  await expect(page.getByRole('heading').first()).toBeVisible()
  await expect(page.getByText('Booking confirmed', { exact: true })).toHaveCount(0)
})
