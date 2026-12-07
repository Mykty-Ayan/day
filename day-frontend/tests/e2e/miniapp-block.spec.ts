/**
 * "Close dates" from the home tile, as the mockup draws it: the object chosen
 * by its number, a booking over the nights named and the button waiting, then
 * "Dates closed".
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp, tapDay } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

test('a booking over the nights is named and waits; free nights close', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  try {
    const guest = `Гаухар ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(1), check_out: futureDate(3) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()

    await openMiniApp(page, authTokens, '/tma')
    await page.getByRole('button', { name: 'Close dates' }).click()
    const block = page.getByRole('dialog', { name: 'Close dates' })
    const main = block.locator('footer').getByRole('button', { name: 'Close dates' })
    await block.getByRole('button', { name: flat.internal_name }).click()

    // Tomorrow, one night: the guest is there.
    await expect(block.getByRole('alert')).toContainText(`These dates have a booking: ${guest}`)
    await expect(main).toBeDisabled()

    await tapDay(block, futureDate(3))
    await tapDay(block, futureDate(5))
    await expect(block.getByRole('alert')).toHaveCount(0)
    await main.click()
    const closed = page.getByRole('dialog', { name: 'Dates closed' })
    await expect(closed).toContainText('Repairs. These nights are not sold until you open them.')
    const blocks = await (
      await request.get(`${API_BASE}/properties/${flat.id}/blocks`, { params: { date_from: futureDate(0), date_to: futureDate(30) } })
    ).json()
    expect(blocks.map((item: { start_date: string; end_date: string; reason: string }) => [item.start_date, item.end_date, item.reason])).toEqual([
      [futureDate(3), futureDate(5), 'Repairs'],
    ])
    await closed.getByRole('button', { name: 'Go home' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
