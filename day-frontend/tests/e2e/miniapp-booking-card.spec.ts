/**
 * The Mini App's booking card as the mockup draws it: the stay and its money in
 * rows, the steps as big buttons, and "Cancel booking" asked on its own screen
 * before the booking is cancelled, then "Booking cancelled" and home.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('the card shows the stay and its money, and cancels only after its own question', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Айгерим ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, guest_phone: '+77015551234', check_in: futureDate(3), check_out: futureDate(5) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()
    const booking = await made.json()
    const paid = await request.post(`${API_BASE}/bookings/${booking.id}/payments`, {
      data: { amount: 5000, type: 'payment', method: 'cash' },
    })
    expect(paid.ok(), await paid.text()).toBeTruthy()

    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    await page.getByText(guest).click()
    const card = page.getByRole('dialog', { name: guest })
    await expect(card.getByRole('heading', { name: 'Booking' })).toBeVisible()
    // A row is its label and its value; the deposit's own block below has a "Deposit" too.
    const row = (label: string) => card.getByText(label, { exact: true }).first().locator('..')
    await expect(row('Total')).toContainText('20,000 ₸')
    await expect(row('Paid')).toContainText('5,000 ₸')
    await expect(row('Deposit')).toContainText('not received')
    await expect(row('Owed')).toContainText('15,000 ₸')
    for (const name of ['Record payment', 'Extend', 'Edit', 'Link for the guest']) {
      await expect(card.getByRole('button', { name, exact: true })).toBeVisible()
    }
    await expect(card.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+77015551234')

    // "Keep it" goes back to the card with nothing changed.
    await card.getByRole('button', { name: 'Cancel booking' }).click()
    const ask = page.getByRole('dialog', { name: 'Cancel the booking?' })
    await expect(ask).toContainText(guest)
    await expect(ask).toContainText("The dates become free. This can't be undone.")
    await ask.getByRole('button', { name: 'Keep it' }).click()
    await expect(card).toBeVisible()
    expect((await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()).booking.status).not.toBe('cancelled')

    await card.getByRole('button', { name: 'Cancel booking' }).click()
    await ask.getByRole('button', { name: 'Cancel booking' }).click()
    const cancelled = page.getByRole('dialog', { name: 'Booking cancelled' })
    await expect(cancelled).toBeVisible()
    await expect
      .poll(async () => (await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()).booking.status)
      .toBe('cancelled')
    await cancelled.getByRole('button', { name: 'Go home' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
