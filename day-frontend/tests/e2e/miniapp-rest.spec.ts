/**
 * The rest of the Mini App from the interface audit of 13 Dec:
 * - in Telegram's dark theme every coloured label reads at 4.5:1 or better;
 * - a read that failed says what to do and offers «Повторить», which brings the list back;
 * - the question field of «Спросить» has a name, the answers are a log, and the field
 *   sits above the tab bar rather than under it.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'

// Telegram's own dark theme (Telegram Desktop, «Night»), as telegram-web-app.js paints it.
const DARK = {
  bg_color: '#17212b',
  text_color: '#f5f5f5',
  hint_color: '#708499',
  link_color: '#6ab3f3',
  button_color: '#5288c1',
  button_text_color: '#ffffff',
  secondary_bg_color: '#232e3c',
  section_bg_color: '#17212b',
  destructive_text_color: '#ec3942',
}

test('in the dark theme every coloured label is readable', async ({ page, authTokens }) => {
  await page.addInitScript((params) => {
    const paint = () => {
      for (const [key, value] of Object.entries(params)) {
        document.documentElement.style.setProperty(`--tg-theme-${key.replace(/_/g, '-')}`, value)
      }
    }
    if (document.documentElement) paint()
    else document.addEventListener('DOMContentLoaded', paint)
  }, DARK)
  const worst: { text: string; ratio: number }[] = []
  for (const path of ['/tma', '/tma?tab=units', '/tma?tab=bookings']) {
    await openMiniApp(page, authTokens, path)
    await expect(page.locator('.tg-hint').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    worst.push(
      ...(await page.evaluate(() => {
        // Chromium reports a color-mix() as `color(srgb r g b / a)` and the rest as `rgb(a)`.
        const parse = (value: string) => {
          const srgb = value.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/)
          if (srgb) return { c: [1, 2, 3].map((i) => Number(srgb[i]) * 255), a: srgb[4] === undefined ? 1 : Number(srgb[4]) }
          const n = value.match(/[\d.]+/g)!.map(Number)
          return { c: n.slice(0, 3), a: n[3] ?? 1 }
        }
        const lum = (c: number[]) => {
          const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const over = (top: { c: number[]; a: number }, under: number[]) => top.c.map((v, i) => v * top.a + under[i] * (1 - top.a))
        // What is painted behind an element: its own and its ancestors' backgrounds, laid over each other.
        const behind = (el: Element | null): number[] => {
          if (!el) return [255, 255, 255]
          const bg = parse(getComputedStyle(el).backgroundColor)
          if (bg.a >= 1) return bg.c
          const under = behind(el.parentElement)
          return bg.a === 0 ? under : over(bg, under)
        }
        return [...document.querySelectorAll('.tg-hint, .tg-good-text, .tg-good, .tg-bad-text, .tg-bad, .tg-accent-text')]
          .filter((el) => (el as HTMLElement).offsetParent && el.textContent?.trim())
          .map((el) => {
            const fg = parse(getComputedStyle(el).color)
            const bg = behind(el)
            const [hi, lo] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x)
            return { text: `${el.className.split(' ')[0]} ${el.textContent!.trim().slice(0, 30)}`, ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 }
          })
          .filter((row) => row.ratio < 4.5)
      })),
    )
  }
  expect(worst).toEqual([])
})

test('a list that did not load offers «Try again», and it comes back', async ({ page, authTokens }) => {
  let broken = true
  await page.route('**/api/v1/bookings?*', (route) => (broken ? route.fulfill({ status: 503, body: '' }) : route.continue()))
  await openMiniApp(page, authTokens, '/tma?tab=bookings')
  const alert = page.getByRole('alert').filter({ hasText: 'Could not load. Check your connection and try again' }).first()
  await expect(alert).toBeVisible({ timeout: 15000 })
  broken = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load' })).toHaveCount(0)
})

test('the question field has a name, the answers are a log, the field is above the tabs', async ({ page, authTokens }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openMiniApp(page, authTokens, '/tma?tab=ask')
  const field = page.getByRole('textbox', { name: 'Question for the assistant' })
  await expect(field).toBeVisible()
  await expect(page.getByRole('log', { name: 'Conversation with the assistant' })).toBeAttached()
  const tabs = await page.getByRole('navigation', { name: 'Sections' }).boundingBox()
  const box = await field.boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(tabs!.y)
})
