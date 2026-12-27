/** Open the Mini App outside Telegram: a stub `window.Telegram` and a sign-in
 *  that hands back the test company's tokens instead of checking initData. */

import type { Locator, Page } from '@playwright/test'

export async function openMiniApp(page: Page, tokens: { access_token: string; refresh_token: string }, path = '/tma') {
  await page.route('https://telegram.org/js/**', (route) => route.fulfill({ body: '', contentType: 'text/javascript' }))
  await page.route('**/api/v1/auth/telegram-miniapp', (route) => route.fulfill({ json: { ...tokens, token_type: 'bearer' } }))
  await page.addInitScript(() => {
    window.Telegram = {
      WebApp: { initData: 'e2e', initDataUnsafe: {}, colorScheme: 'light', themeParams: {}, ready: () => {}, expand: () => {}, close: () => {} },
    }
  })
  await page.goto(path)
}

/** Tap a day on the Mini App's month (`yyyy-MM-dd`), turning to the next month while it is not shown. */
export async function tapDay(scope: Locator | Page, iso: string) {
  const name = new Date(`${iso}T12:00:00`).toLocaleDateString('en', { month: 'long', day: 'numeric' })
  const day = scope.getByRole('button', { name: new RegExp(`^\\w+, ${name}(,|$)`) })
  for (let turn = 0; turn < 2 && !(await day.isVisible()); turn += 1) {
    await scope.getByRole('button', { name: 'Next month' }).click()
  }
  await day.click()
}
