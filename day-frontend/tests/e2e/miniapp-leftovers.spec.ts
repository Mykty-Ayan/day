/**
 * The Mini App's small things from the interface audit of 13 Dec:
 * - the Mini App covers the screen's edges, so the bars' safe-area padding is real on an
 *   iPhone; the cabinet does not;
 * - the button to the guest says what it does, and an object with one name is named once;
 * - at 320px the object's three buttons hold their labels;
 * - opening closed nights shows an open lock, not a bin.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('the small things of a booking card and an object at 320px', async ({ page, request, authTokens }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const made = createTestProperty()
  const flat = await (await request.post(`${API_BASE}/properties`, { data: { ...made, name: made.internal_name } })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Арман ${Date.now().toString().slice(-6)}`
    const booked = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, guest_phone: '+77015551234', check_in: futureDate(3), check_out: futureDate(5) }),
    })
    expect(booked.ok(), await booked.text()).toBeTruthy()
    const closed = await request.post(`${API_BASE}/properties/${flat.id}/blocks`, {
      data: { start_date: futureDate(10), end_date: futureDate(12), reason: 'Repairs' },
    })
    expect(closed.ok(), await closed.text()).toBeTruthy()

    await page.goto('/')
    // The cabinet sends a signed-in owner on to «Today»; the next goto waits for it, or WebKit cuts one with the other.
    await page.waitForURL(/\/bookings\/today/)
    await expect(page.getByRole('heading', { name: /today/i }).first()).toBeVisible()
    expect.soft(await page.locator('meta[name="viewport"]').getAttribute('content')).not.toContain('viewport-fit')

    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    await expect.soft(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/)

    await page.getByText(guest).click()
    const card = page.getByRole('dialog', { name: guest })
    await expect.soft(card.getByRole('button', { name: 'Send to guest' })).toBeVisible()
    const unit = card.getByText('Property', { exact: true }).first().locator('..')
    await expect(unit).toContainText(flat.internal_name)
    await expect.soft(unit).not.toContainText('·')
    await card.getByRole('button', { name: 'Back' }).click()

    // The object's three buttons, in Russian (the longest words): each label inside its button.
    await page.evaluate(() => localStorage.setItem('language', 'ru'))
    await page.reload()
    await page.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Объекты' }).click()
    await page.getByText(flat.internal_name).first().click()
    let sheet = page.getByRole('dialog', { name: flat.internal_name })
    const three = sheet.getByRole('button', { name: /^(Закрыть даты|Изменить|Цены)$/ })
    await expect(three).toHaveCount(3)
    expect.soft(await three.evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent))).toEqual([])
    await page.evaluate(() => localStorage.setItem('language', 'en'))
    await page.reload()
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Units' }).click()
    await page.getByText(flat.internal_name).first().click()
    sheet = page.getByRole('dialog', { name: flat.internal_name })

    await sheet.getByRole('button', { name: 'Close dates' }).click()
    const reopen = page.getByRole('button', { name: 'Open these nights' })
    await expect(reopen).toBeVisible()
    await expect.soft(reopen.locator('svg')).toHaveClass(/lucide-lock-open/)
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
