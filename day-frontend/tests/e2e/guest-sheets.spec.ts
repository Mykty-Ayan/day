/**
 * The windows from the bottom edge of the guest pages, one for all of them (Sheet.tsx): a finger pulls one
 * down by its heading and it closes, as the photos do; the heading with the close button stays on the screen
 * however long the window is. Real touches through the browser's own input, as in guest-photo-swipe.
 */

import { test, expect, type Page } from '@playwright/test'
import { dayFrom, GUEST_CODE, panelAnswer, stubGuestPages } from '../fixtures/guest-pages'

// A small phone with the browser's bars out: the booking window is taller than this.
test.use({ viewport: { width: 360, height: 560 }, hasTouch: true })
test.skip(({ browserName }) => browserName !== 'chromium', 'the touches go through the Chrome DevTools protocol, which WebKit has not')

async function drag(page: Page, from: [number, number], to: [number, number], steps = 10) {
  const cdp = await page.context().newCDPSession(page)
  const at = (k: number) => ({ x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps, id: 1 })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] })
  for (let k = 1; k <= steps; k += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(k)] })
    await page.waitForTimeout(20)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('the booking window keeps its heading on the screen and closes by a drag down', async ({ page }) => {
  await stubGuestPages(page)
  await page.goto(`/altyn/ab12cd3?in=${dayFrom(3)}&out=${dayFrom(6)}&guests=2`)
  await page.getByRole('button', { name: 'Забронировать' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Бронь' })
  const close = sheet.getByRole('button', { name: 'Закрыть' })
  await expect(close).toBeInViewport({ ratio: 1 })

  // The rest scrolls under the heading; a drag there is a scroll and closes nothing.
  await page.waitForTimeout(400)
  await drag(page, [180, 480], [180, 200])
  await expect(close).toBeInViewport({ ratio: 1 })
  await drag(page, [180, 250], [180, 500])
  await expect(sheet).toHaveCount(1)

  // By the heading: a little way springs back, further closes.
  const top = async () => Math.round((await close.boundingBox())!.y)
  const y = await top()
  await drag(page, [60, y + 20], [60, y + 70], 20)
  await expect.poll(top).toBe(y)
  await page.waitForTimeout(250)
  await drag(page, [60, y + 20], [60, y + 200])
  await expect(sheet).toHaveCount(0)
})

test('the help window of a booking is pulled down by its strip, and every other way out works', async ({ page }) => {
  await stubGuestPages(page, { panel: panelAnswer(0) })
  await page.goto(`/g/${GUEST_CODE}`)
  const open = () => page.getByRole('button', { name: 'Написать нам' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Связь с нами' })
  await open()
  await expect(sheet).toBeVisible()
  await page.waitForTimeout(400)
  const box = (await sheet.boundingBox())!
  await drag(page, [180, box.y + 8], [180, box.y + 180])
  await expect(sheet).toHaveCount(0)

  await open()
  await sheet.getByRole('button', { name: 'Закрыть' }).tap()
  await expect(sheet).toHaveCount(0)
  await open()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  // Outside it, over the dimmed page.
  await open()
  await page.waitForTimeout(400)
  await page.touchscreen.tap(180, 20)
  await expect(sheet).toHaveCount(0)
})
