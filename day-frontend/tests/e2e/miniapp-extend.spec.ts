/**
 * "Extend" in the Mini App as the mockup draws it: opened from the booking card,
 * the new check-out with the extra and the total, the stay in the way named,
 * then "Extended until …" and the extra taken on the payment screen.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('one more night: the extra and the total, the next guest in the way of two, then the extra to take', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Асель ${Date.now().toString().slice(-6)}`
    const next = `Следующий ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(3), check_out: futureDate(5) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()
    const booking = await made.json()
    // A pending booking does not grow: confirmed first, as a phone booking is.
    const confirmed = await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { target_status: 'confirmed' } })
    expect(confirmed.ok(), await confirmed.text()).toBeTruthy()
    const after = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: next, check_in: futureDate(6), check_out: futureDate(8) }),
    })
    expect(after.ok(), await after.text()).toBeTruthy()

    const asked: string[] = []
    page.on('dialog', (dialog) => {
      asked.push(dialog.message())
      void dialog.accept()
    })
    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    await page.getByText(guest).click()
    await page.getByRole('dialog', { name: guest }).getByRole('button', { name: 'Extend', exact: true }).click()

    const extend = page.getByRole('dialog', { name: 'Extend', exact: true })
    await expect(extend).toContainText(guest)
    await expect(extend.getByRole('button', { name: '+1 night' })).toHaveAttribute('aria-pressed', 'true')
    const row = (label: string) => extend.getByText(label, { exact: true }).locator('..')
    await expect(row('Extra')).toContainText('10,000 ₸')
    await expect(row('Booking total')).toContainText('30,000 ₸')

    // Two nights run into the next guest: said, and the button waits.
    await extend.getByRole('button', { name: '+2 nights' }).click()
    await expect(extend.getByRole('alert')).toContainText(`is taken — ${next}`)
    await expect(extend.getByRole('button', { name: /^Extend until/ })).toBeDisabled()

    await extend.getByRole('button', { name: '+1 night' }).click()
    await extend.getByRole('button', { name: /^Extend until/ }).click()
    const done = page.getByRole('dialog', { name: /^Extended until/ })
    await expect(done).toContainText('Extra 10,000 ₸, total 30,000 ₸')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('The total becomes 30,000 ₸')
    const saved = (await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()).booking
    expect(saved.check_out.slice(0, 10)).toBe(futureDate(6))
    expect(Number(saved.total_price)).toBe(30000)

    await done.getByRole('button', { name: 'Record the extra 10,000 ₸' }).click()
    await expect(page.getByRole('dialog', { name: 'Record payment' })).toContainText(guest)
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('the home tile: who to extend, then that guest; back returns to the list, then home', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Ерлан ${Date.now().toString().slice(-6)}`
    const pending = `Ждёт ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(0), check_out: futureDate(2) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()
    const booking = await made.json()
    await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { target_status: 'confirmed' } })
    // Not confirmed yet: it cannot grow, so the list leaves it out.
    const other = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
    await request.post(`${API_BASE}/properties/${other.id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${other.id}/pricing`, { data: PRICING })
    try {
      await request.post(`${API_BASE}/bookings`, {
        data: createTestBooking(other.id, { guest_name: pending, check_in: futureDate(0), check_out: futureDate(1) }),
      })

      await openMiniApp(page, authTokens, '/tma')
      await page.getByRole('button', { name: 'Extend' }).click()
      const pick = page.getByRole('dialog', { name: 'Whom to extend' })
      await expect(pick.getByText(guest)).toBeVisible()
      await expect(pick.getByText(pending)).toHaveCount(0)
      await pick.getByText(guest).click()

      const extend = page.getByRole('dialog', { name: 'Extend', exact: true })
      await expect(extend).toContainText(guest)
      await extend.getByRole('button', { name: 'Back' }).click()
      await expect(pick).toBeVisible()
      await pick.getByRole('button', { name: 'Back' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    } finally {
      await request.delete(`${API_BASE}/properties/${other.id}`)
    }
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
