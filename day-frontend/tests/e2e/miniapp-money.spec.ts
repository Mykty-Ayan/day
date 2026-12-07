/**
 * The Mini App's money tab: who owes, who paid, an expense recorded from the
 * phone, the month's figures; "Ask" moved from the bottom bar to the header.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

test('money tab shows debts, payments and expenses, and records an expense', async ({ page, request, authTokens }) => {
  const pricing = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }
  const flats = []
  const stamp = Date.now().toString().slice(-6)
  const guests = [`Должник ${stamp}`, `Плательщик ${stamp}`]
  const bookings = []
  for (const guest of guests) {
    const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
    await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: pricing })
    flats.push(flat)
    // Arriving today: inside this month whatever the date.
    const created = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(0), check_out: futureDate(1) }),
    })
    expect(created.ok()).toBeTruthy()
    bookings.push(await created.json())
  }
  const total = Number(bookings[1].total_price)
  const payment = await request.post(`${API_BASE}/bookings/${bookings[1].id}/payments`, {
    data: { amount: total, type: 'payment', method: 'cash' },
  })
  expect(payment.ok()).toBeTruthy()

  try {
    await openMiniApp(page, authTokens)
    // Money opens from home's debt line.
    await page.getByRole('button', { name: /Who owes/ }).click()
    await expect(page).toHaveURL(/tab=money/)

    await expect(page.getByText('Income')).toBeVisible()
    await expect(page.getByText('Profit')).toBeVisible()
    const owing = page.locator('section', { hasText: 'Guests owe' })
    await expect(owing.getByText(guests[0])).toBeVisible()
    await expect(owing.getByText(guests[1])).toHaveCount(0)
    const paid = page.locator('section', { hasText: 'Paid ·' })
    await expect(paid.getByText(guests[1])).toBeVisible()

    // An expense from the phone, as the mockup draws it: the sum, what for, the object.
    await page.getByRole('button', { name: 'New expense' }).click()
    const sheet = page.getByRole('dialog', { name: 'Expense', exact: true })
    const record = sheet.locator('footer').getByRole('button')
    await expect(record).toHaveText('Record expense')
    await expect(record).toBeDisabled()
    await sheet.getByLabel('Amount, ₸').fill('7 500')
    await expect(record).toHaveText('Record 7,500 ₸')
    await sheet.getByLabel('Another category').selectOption('internet')
    await sheet.getByRole('button', { name: flats[0].internal_name }).click()
    await sheet.getByLabel('Note').fill(`Wi-Fi ${stamp}`)
    await record.click()
    const done = page.getByRole('dialog', { name: 'Expense recorded' })
    await expect(done).toContainText(`7,500 ₸ · Internet · property ${flats[0].internal_name}`)
    // "Go home", then back to money: the expense is listed.
    await done.getByRole('button', { name: 'Go home' }).click()
    await page.getByRole('button', { name: /Who owes/ }).click()
    const spent = page.locator('section', { hasText: 'Spent ·' })
    await expect(spent.getByText(`Wi-Fi ${stamp}`)).toBeVisible()
    await expect(spent).toContainText('7,500')

    // A debt opens its booking card.
    await owing.getByText(guests[0]).click()
    await expect(page.getByRole('dialog', { name: guests[0] })).toBeVisible()
  } finally {
    const listed = await (await request.get(`${API_BASE}/expenses`, { params: { date_from: futureDate(-40), date_to: futureDate(40) } })).json()
    for (const expense of listed.filter((item: { note: string | null }) => item.note === `Wi-Fi ${stamp}`)) {
      await request.post(`${API_BASE}/expenses/${expense.id}/void`)
    }
    for (const flat of flats) await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('the costs tile says how much of it is the platforms\' commission', async ({ page, authTokens }) => {
  // The month's figures as the server gives them, with a commission in the costs.
  await page.route('**/api/v1/analytics/metrics**', async (route) => {
    const body = await (await route.fetch()).json()
    body.summary = { ...body.summary, total_expenses: 61150, total_commission: 45120 }
    await route.fulfill({ json: body })
  })
  await openMiniApp(page, authTokens, '/tma?tab=money')
  await expect(page.getByText(/^of which platform commission 45\D?120\s₸$/)).toBeVisible()
})

test("home's \"Guests owe\" is the money tab's sum: a guest gone this month still owes", async ({ page, authTokens }) => {
  // A stay that ended yesterday with 25 000 unpaid: it is in the month, not among
  // today's or the coming stays, so only the month's list can count it.
  const day = (shift: number) => new Date(Date.now() + shift * 86400000).toISOString().slice(0, 10)
  const gone = {
    id: 'e2e-gone-owing', status: 'checked_out', guest_name: 'Ушедший должник', property_name: 'E2E',
    check_in: `${day(-3)}T14:00:00`, check_out: `${day(-1)}T12:00:00`, total_price: 40000, paid_amount: 15000, orders_due: 0,
  }
  await page.route('**/api/v1/bookings/today?*', (route) => route.fulfill({ json: { check_ins: [], check_outs: [], in_house: [] } }))
  await page.route('**/api/v1/bookings?*', (route) =>
    route.fulfill({ json: { items: [gone], total: 1, page: 1, per_page: 100, pages: 1 } }),
  )
  await openMiniApp(page, authTokens)

  const line = page.getByRole('button', { name: /Who owes/ })
  await expect(line).toContainText(/Guests owe 25\D?000\s₸/)
  await page.getByRole('button', { name: 'Record payment' }).click()
  const picker = page.getByRole('dialog', { name: 'Who is paying' })
  await expect(picker.getByRole('button', { name: /Ушедший должник/ })).toContainText(/25\D?000\s₸/)
})
