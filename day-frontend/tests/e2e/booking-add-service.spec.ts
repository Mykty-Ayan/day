import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, createTestBooking, createTestPricing, futureDate, API_BASE } from '../fixtures/test-data'

test('a manager adds a per-night service to a two-night booking', async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  expect(made.ok(), await made.text()).toBeTruthy()
  const prop = await made.json()
  await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })
  await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing() })
  const service = await request.post(`${API_BASE}/inventory/products`, {
    data: { kind: 'service', name: 'Завтрак', price: 5000, per_night: true },
  })
  expect(service.ok(), await service.text()).toBeTruthy()
  const booking = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(prop.id, { check_in: futureDate(7), check_out: futureDate(9) }),
  })
  expect(booking.ok(), await booking.text()).toBeTruthy()
  const { id } = await booking.json()

  await page.addInitScript(() => localStorage.setItem('language', 'ru'))
  await page.goto(`/bookings/${id}`)
  const orders = page.getByRole('region', { name: 'Заказы' })
  await orders.getByRole('button', { name: 'Добавить услугу' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('5 000 ₸ за ночь')).toBeVisible()
  await expect(dialog.getByText('10 000 ₸ за 2 ночи')).toBeVisible()
  await expect(dialog.getByTestId('services-total')).toHaveText('0 ₸')
  await dialog.getByRole('checkbox', { name: /Завтрак/ }).click()
  await expect(dialog.getByTestId('services-total')).toHaveText('10 000 ₸')
  await dialog.getByRole('button', { name: 'Добавить', exact: true }).click()

  await expect(page.getByText(/Заказ №\d+ добавлен/)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(orders.getByText(/^Завтрак, /)).toBeVisible()
  await expect(orders.getByText('10 000 ₸')).toBeVisible()
  await expect(page.getByText(/^Заказ услуг: Завтрак, /)).toBeVisible()
  // The only service is ordered now: it is shown, and cannot be ticked again.
  await orders.getByRole('button', { name: 'Добавить услугу' }).click()
  await expect(page.getByRole('dialog').getByText('Уже заказана')).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /Завтрак/ })).toBeDisabled()
})

test('a company with both ways of paying: the manager picks the booking', async ({ page, request }) => {
  const settings = await request.patch(`${API_BASE}/settings`, { data: { minibar_invoice: true, minibar_on_booking: true } })
  expect(settings.ok(), await settings.text()).toBeTruthy()
  const made = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  const prop = await made.json()
  await request.post(`${API_BASE}/properties/${prop.id}/status`, { data: { status: 'active' } })
  await request.put(`${API_BASE}/properties/${prop.id}/pricing`, { data: createTestPricing() })
  const service = await request.post(`${API_BASE}/inventory/products`, {
    data: { kind: 'service', name: 'Завтрак', price: 5000, per_night: true },
  })
  expect(service.ok(), await service.text()).toBeTruthy()
  const booking = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(prop.id, { check_in: futureDate(7), check_out: futureDate(9) }),
  })
  const { id } = await booking.json()

  await page.addInitScript(() => localStorage.setItem('language', 'ru'))
  await page.goto(`/bookings/${id}`)
  const orders = page.getByRole('region', { name: 'Заказы' })
  await orders.getByRole('button', { name: 'Добавить услугу' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('radio', { name: 'По счёту Kaspi' })).toBeChecked()
  await dialog.getByRole('checkbox', { name: /Завтрак/ }).click()
  await dialog.getByRole('radio', { name: 'К оплате брони' }).click()
  await expect(dialog.getByRole('radio', { name: 'К оплате брони' })).toBeChecked()
  await dialog.getByRole('button', { name: 'Добавить', exact: true }).click()

  await expect(dialog).toBeHidden()
  await expect(orders.getByText(/^Завтрак, /)).toBeVisible()
  await expect(orders.getByText('принят', { exact: true })).toBeVisible()
  await expect(orders.getByText('к оплате брони')).toBeVisible()
})
