/**
 * A window over a guest page holds the keyboard (the audit of 13 Dec): Tab stays in it,
 * Escape closes it wherever the focus is, and the focus goes back to what opened it.
 * The hand-made windows let Tab walk out onto the page behind, and Escape then did nothing.
 */
import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, flatPagePath, API_BASE } from '../fixtures/test-data'

test('the language window keeps the focus and gives it back', async ({ browser, request, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit, as Safari by default, tabs to fields only: buttons and links are skipped')
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty({ name: 'Студия у парка' }) })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  const code = (await (await request.get(`${API_BASE}/properties/${id}`)).json()).public_code as string

  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const page = await guest.newPage()
  await page.goto(await flatPagePath(request, code))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Студия у парка')

  const opener = page.getByRole('button', { name: /^Язык/ })
  await opener.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Язык' })
  await expect(dialog).toBeVisible()
  for (let n = 0; n < 12; n += 1) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `Tab ${n + 1} left the window`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  await guest.close()
})
