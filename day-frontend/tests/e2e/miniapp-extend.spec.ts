/**
 * "Extend" in the Mini App as the mockup draws it: opened from the booking card,
 * the new check-out with the extra and the total, the stay in the way named,
 * then "Extended until …" and the extra taken on the payment screen.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp, tapDay } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('one more night: the extra and the total, the next guest in the way of two, then the extra to take', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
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
})

test('the home tile: who to extend, then that guest; back returns to the list, then home', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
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
})

test('a price set by hand grows by the tariff too: when extended, and when the dates are edited', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  const guest = `Наиль ${Date.now().toString().slice(-6)}`
  const made = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(3), check_out: futureDate(4) }),
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  const { id } = await made.json()
  await request.post(`${API_BASE}/bookings/${id}/status`, { data: { target_status: 'confirmed' } })
  // An early check-in: 18,000 agreed for a night of 10,000.
  await request.patch(`${API_BASE}/bookings/${id}`, { data: { total_price: 18000 } })
  const read = async () => (await (await request.get(`${API_BASE}/bookings/${id}`)).json()).booking

  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.message())
    void dialog.accept()
  })
  await openMiniApp(page, authTokens, '/tma?tab=bookings')
  await page.getByText(guest).click()
  await page.getByRole('dialog', { name: guest }).getByRole('button', { name: 'Extend', exact: true }).click()
  const extend = page.getByRole('dialog', { name: 'Extend', exact: true })
  const row = (label: string) => extend.getByText(label, { exact: true }).locator('..')
  await expect(row('Extra')).toContainText('10,000 ₸')
  await expect(row('Booking total')).toContainText('28,000 ₸')
  await expect(extend.getByText('hand-set price')).toBeVisible()
  await extend.getByRole('button', { name: /^Extend until/ }).click()
  const done = page.getByRole('dialog', { name: /^Extended until/ })
  await expect(done).toContainText('Extra 10,000 ₸, total 28,000 ₸')
  expect(asked[0]).toContain('The total becomes 28,000 ₸')
  expect(Number((await read()).total_price)).toBe(28000)

  // The same through "Edit": one more night asks, and the chosen sum is saved.
  await done.getByRole('button', { name: 'Go home' }).click()
  await page.getByRole('button', { name: 'Bookings' }).click()
  await page.getByText(guest).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Edit booking' })
  // The month is on the screen: tapDay turns it while the day is not to be seen.
  await expect(edit.getByText('Price 28,000 ₸ — unchanged')).toBeVisible()
  await tapDay(edit, futureDate(3))
  await tapDay(edit, futureDate(6))
  await expect(edit.getByText('Price: 28,000 ₸ → 38,000 ₸')).toBeVisible()
  await edit.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(edit.getByRole('alert')).toContainText('set by hand')
  await edit.getByRole('button', { name: /^Reprice/ }).click()
  await expect(page.getByRole('dialog', { name: 'Booking changed' })).toContainText('38,000 ₸')
  expect(Number((await read()).total_price)).toBe(38000)
})
