/**
 * A field under 16px on a touch phone: iOS Safari zooms the page in when it is tapped and
 * stays zoomed, so a page as wide as the screen slides sideways. The owner met it on the
 * phone; Chromium does not zoom, so the test reads the size the field is drawn at.
 */
import { test, expect } from '../fixtures/e2e-auth'
import { inRussian } from '../fixtures/screen-checks'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const SCREENS = ['/bookings', '/bookings/new', '/properties/new', '/blacklist', '/settings', '/settings/team', '/site', '/cleaning/new']

test('every field on a touch phone is at least 16px', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox has no mobile emulation')
  await inRussian(page)
  for (const path of SCREENS) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('input:not([type=hidden], [type=checkbox], [type=radio], [type=file]), select, textarea')]
        .filter((field) => field.getClientRects().length > 0)
        .map((field) => `${field.outerHTML.slice(0, 80)} — ${getComputedStyle(field).fontSize}`)
        .filter((line) => parseFloat(line.split(' — ').at(-1)!) < 16),
    )
    expect.soft(small, `${path}: fields under 16px`).toEqual([])
  }
})
