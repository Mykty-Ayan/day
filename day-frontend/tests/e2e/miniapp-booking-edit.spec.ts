/**
 * "Edit booking" in the Mini App as the mockup draws it: the dates on a month,
 * the price line, then "Booking changed". New dates on a system price ask
 * whether to reprice, a typed price is confirmed first, and a negative price
 * never leaves the phone.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

test('a booking is edited from the Mini App card', async ({ page, request, authTokens }) => {
  const property = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${property.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${property.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const guest = `Айгерим ${Date.now().toString().slice(-6)}`
  const created = await (
    await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(property.id, { guest_name: guest, check_in: futureDate(3), check_out: futureDate(5) }),
    })
  ).json()
  const read = async () => (await (await request.get(`${API_BASE}/bookings/${created.id}`)).json()).booking

  await page.route('https://telegram.org/js/**', (route) => route.fulfill({ body: '', contentType: 'text/javascript' }))
  await page.route('**/api/v1/auth/telegram-miniapp', (route) =>
    route.fulfill({ json: { ...authTokens, token_type: 'bearer' } }),
  )
  await page.addInitScript(() => {
    window.Telegram = {
      WebApp: { initData: 'e2e', initDataUnsafe: {}, colorScheme: 'light', themeParams: {}, ready: () => {}, expand: () => {}, close: () => {} },
    }
  })

  await page.goto('/tma?tab=bookings')
  await page.getByText(guest).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Edit booking' })
  const save = edit.getByRole('button', { name: 'Save', exact: true })
  const dayButton = (iso: string) =>
    edit.getByRole('button', { name: new RegExp(`^\\w+, ${new Date(`${iso}T12:00:00`).toLocaleDateString('en', { month: 'long', day: 'numeric' })}`) })

  await expect(edit.getByText('Price 20,000 ₸ — unchanged')).toBeVisible()
  // One more night: the month shows it, the price line says what it becomes.
  await dayButton(futureDate(3)).click()
  await dayButton(futureDate(6)).click()
  await expect(edit.getByText('Price: 20,000 ₸ → 30,000 ₸')).toBeVisible()
  // A system price: the operator chooses, and keeps the old sum.
  await save.click()
  await edit.getByRole('button', { name: /^Keep/ }).click()
  const done = page.getByRole('dialog', { name: 'Booking changed' })
  await expect(done).toContainText(guest)
  await expect.poll(async () => (await read()).check_out.slice(0, 10)).toBe(futureDate(6))
  expect(Number((await read()).total_price)).toBe(Number(created.total_price))
  await done.getByRole('button', { name: 'Go home' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // A negative price is refused on the phone.
  await page.getByRole('button', { name: 'Bookings' }).click()
  await page.getByText(guest).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await edit.getByLabel('Own price, ₸').fill('-5')
  await save.click()
  await expect(edit.getByRole('alert')).toContainText('The price is a number from 0')

  // A typed price is confirmed first (the browser's confirm outside Telegram).
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('Booking price')
    void dialog.accept()
  })
  await edit.getByLabel('Own price, ₸').fill('25 000')
  await expect(edit.getByText('Price: 20,000 ₸ → 25,000 ₸')).toBeVisible()
  await save.click()
  await expect(page.getByRole('dialog', { name: 'Booking changed' })).toBeVisible()
  await expect.poll(async () => Number((await read()).total_price)).toBe(25000)

  // A door code: typed, saved without touching the price, and on the card afterwards.
  await page.getByRole('dialog', { name: 'Booking changed' }).getByRole('button', { name: 'Go home' }).click()
  await page.getByRole('button', { name: 'Bookings' }).click()
  await page.getByText(guest).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await edit.getByLabel('Door code').fill(' 4512# ')
  await save.click()
  await expect(page.getByRole('dialog', { name: 'Booking changed' })).toBeVisible()
  await expect.poll(async () => (await read()).door_code).toBe('4512#')
  expect(Number((await read()).total_price)).toBe(25000)
  await page.getByRole('dialog', { name: 'Booking changed' }).getByRole('button', { name: 'Go home' }).click()
  await page.getByRole('button', { name: 'Bookings' }).click()
  await page.getByText(guest).click()
  await expect(page.getByText('Door code', { exact: true })).toBeVisible()
  await expect(page.getByText('4512#', { exact: true })).toBeVisible()
})

test('the server refuses a negative price from any caller', async ({ request }) => {
  const property = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${property.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${property.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const created = await (await request.post(`${API_BASE}/bookings`, { data: createTestBooking(property.id) })).json()
  const refused = await request.patch(`${API_BASE}/bookings/${created.id}`, { data: { total_price: -100 } })
  expect(refused.status()).toBe(422)
})

test('the home tile: which booking to edit, then that booking; back returns to the list, then home', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const guest = `Гаухар ${Date.now().toString().slice(-6)}`
  const leaving = `Уезжает ${Date.now().toString().slice(-6)}`
  const made = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(2), check_out: futureDate(4) }),
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  // Leaving today: nothing left to change, so the list leaves it out.
  const gone = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { guest_name: leaving, check_in: futureDate(-2), check_out: futureDate(0) }),
  })
  expect(gone.ok(), await gone.text()).toBeTruthy()
  const goneId = (await gone.json()).id
  await request.post(`${API_BASE}/bookings/${goneId}/status`, { data: { target_status: 'confirmed' } })
  await request.post(`${API_BASE}/bookings/${goneId}/status`, { data: { target_status: 'checked_in' } })

  await openMiniApp(page, authTokens, '/tma')
  await page.getByRole('button', { name: 'Edit booking' }).click()
  const pick = page.getByRole('dialog', { name: 'Which booking to edit' })
  await expect(pick.getByText(guest)).toBeVisible()
  await expect(pick.getByText(leaving)).toHaveCount(0)
  await pick.getByText(guest).click()

  const edit = page.getByRole('dialog', { name: 'Edit booking' })
  await expect(edit).toContainText(guest)
  await edit.getByRole('button', { name: 'Back' }).click()
  await expect(pick).toBeVisible()
  await pick.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
