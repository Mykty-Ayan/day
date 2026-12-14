/**
 * The Mini App's windows from the interface audit of 13 Dec: a screen over the app and a
 * bottom sheet keep the keyboard inside them, Escape closes the top one and the focus goes
 * back; a field shows where the keyboard is; the active tab is marked by shape as well as
 * colour; the text for the guest keeps its width and the app's font at 320px.
 */

import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

/** Tabs `times` times and says whether the focus ever left `scope`. */
async function tabsStayIn(page: Page, scope: Locator, times = 25) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press('Tab')
    if (!(await scope.evaluate((el) => el.contains(document.activeElement)))) return false
  }
  return true
}

test('a screen and a sheet keep the keyboard; Escape closes the top one', async ({ page, request, authTokens, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit, as Safari by default, tabs to fields only: buttons and links are skipped')
  await page.setViewportSize({ width: 320, height: 700 })
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  try {
    const guest = `Дана ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, guest_phone: '+77015551234', check_in: futureDate(3), check_out: futureDate(5) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()

    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    // The active tab has a bar of its own, not only its colour.
    const tab = page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Bookings' })
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect(tab.locator('span[aria-hidden="true"]')).toBeVisible()

    await page.getByText(guest).click()
    const card = page.getByRole('dialog', { name: guest })
    await expect(card.getByRole('heading', { name: 'Booking' })).toBeVisible()
    expect(await tabsStayIn(page, card)).toBe(true)

    // The text for the guest: the app's font, and the card's width rather than a sliver.
    const text = card.locator('pre')
    const looks = await text.evaluate((el) => ({ font: getComputedStyle(el).fontFamily, width: el.getBoundingClientRect().width }))
    expect(looks.font).not.toMatch(/mono/i)
    expect(looks.width).toBeGreaterThan(250)

    const opener = card.getByRole('button', { name: 'Edit guest' })
    await opener.click()
    const sheet = page.getByRole('dialog', { name: 'Edit guest' })
    await expect(sheet).toBeVisible()
    expect(await tabsStayIn(page, sheet)).toBe(true)

    // A field shows the focus in the theme's button colour.
    const field = sheet.getByRole('textbox').first()
    await field.focus()
    expect(await field.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')

    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(card).toBeVisible()
    await expect(opener).toBeFocused()
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
