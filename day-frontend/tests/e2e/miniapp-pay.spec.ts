/**
 * "Record payment" in the Mini App as the mockup draws it: opened from the
 * booking card, the rest chosen, the deposit ticked beside it, the sum named in
 * a confirmation, then "Payment recorded" and back to the card. Back from the
 * screen returns to the card with nothing recorded.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 5000, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('the rest and the deposit in one go, then "Payment recorded" and the card', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Гаухар ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, guest_phone: '+77015554321', check_in: futureDate(3), check_out: futureDate(5) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()
    const booking = await made.json()
    const paid = await request.post(`${API_BASE}/bookings/${booking.id}/payments`, {
      data: { amount: 5000, type: 'payment', method: 'cash' },
    })
    expect(paid.ok(), await paid.text()).toBeTruthy()

    const asked: string[] = []
    page.on('dialog', (dialog) => {
      asked.push(dialog.message())
      void dialog.accept()
    })
    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    await page.getByText(guest).click()
    const card = page.getByRole('dialog', { name: guest })
    await card.getByRole('button', { name: 'Record payment', exact: true }).click()

    const pay = page.getByRole('dialog', { name: 'Record payment' })
    await expect(pay).toContainText(guest)
    await expect(pay).toContainText('Paid 5,000 ₸ of 20,000 ₸ · owes 15,000 ₸')
    await expect(pay.getByRole('button', { name: 'Balance 15,000 ₸' })).toHaveAttribute('aria-pressed', 'true')
    await expect(pay.getByRole('button', { name: 'Kaspi / transfer' })).toHaveAttribute('aria-pressed', 'true')
    await expect(pay.getByRole('button', { name: 'Record 15,000 ₸', exact: true })).toBeEnabled()

    // Back first: the card again, nothing recorded.
    await pay.getByRole('button', { name: 'Back' }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: 'Record payment', exact: true }).click()

    await pay.getByRole('button', { name: 'Cash' }).click()
    await pay.getByRole('checkbox', { name: 'Deposit of 5,000 ₸ received too' }).click()
    await pay.getByRole('button', { name: 'Record 15,000 ₸ + deposit' }).click()

    const done = page.getByRole('dialog', { name: 'Payment recorded' })
    await expect(done).toContainText('For the stay 15,000 ₸')
    await expect(done).toContainText('Deposit 5,000 ₸')
    await expect(done).toContainText('Cash')
    await expect(done).toContainText('Nothing owed')
    expect(asked).toEqual(['Record a payment of 15,000 ₸ (Cash) and a deposit of 5,000 ₸?'])

    const detail = await (await request.get(`${API_BASE}/bookings/${booking.id}`)).json()
    expect(detail.payments.filter((item: { status: string }) => item.status === 'completed')).toHaveLength(2)
    const deposits = await (await request.get(`${API_BASE}/bookings/${booking.id}/deposits`)).json()
    expect(deposits.map((item: { status: string; amount: number }) => [item.status, Number(item.amount)])).toEqual([['paid', 5000]])

    await done.getByRole('button', { name: 'Open booking' }).click()
    const row = (label: string) => card.getByText(label, { exact: true }).first().locator('..')
    await expect(row('Owed')).toContainText('none')
    await expect(row('Deposit')).toContainText('received')
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('the deposit alone when nothing is owed for the stay', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Ерлан ${Date.now().toString().slice(-6)}`
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, check_in: futureDate(3), check_out: futureDate(5) }),
    })
    const booking = await made.json()
    await request.post(`${API_BASE}/bookings/${booking.id}/payments`, { data: { amount: 20000, type: 'payment', method: 'card' } })

    page.on('dialog', (dialog) => void dialog.accept())
    await openMiniApp(page, authTokens, '/tma?tab=bookings')
    await page.getByText(guest).click()
    await page.getByRole('dialog', { name: guest }).getByRole('button', { name: 'Record payment', exact: true }).click()

    const pay = page.getByRole('dialog', { name: 'Record payment' })
    await expect(pay).toContainText('Paid 20,000 ₸ of 20,000 ₸ · nothing owed')
    await expect(pay.getByRole('button', { name: 'Deposit only' })).toHaveAttribute('aria-pressed', 'true')
    await expect(pay.getByRole('checkbox')).toHaveCount(0)
    await pay.getByRole('button', { name: 'Record deposit 5,000 ₸' }).click()

    const done = page.getByRole('dialog', { name: 'Deposit recorded' })
    await expect(done).toContainText('Deposit 5,000 ₸')
    await expect(done).toContainText('Nothing owed')
    await done.getByRole('button', { name: 'Go home' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('the home tile: who is paying, then that guest\'s payment; back returns to the list', async ({ page, request, authTokens }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  try {
    const guest = `Данияр ${Date.now().toString().slice(-6)}`
    // From today: always among this month's stays, which the list reads.
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, { guest_name: guest, guest_phone: '+77019998877', check_in: futureDate(0), check_out: futureDate(1) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()

    await openMiniApp(page, authTokens, '/tma')
    await page.getByRole('button', { name: 'Record payment' }).click()
    const pick = page.getByRole('dialog', { name: 'Who is paying' })
    await expect(pick).toContainText('Everyone who owes or whose deposit has not come in.')
    await pick.getByRole('searchbox').fill('99988')
    await expect(pick.getByText(guest)).toBeVisible()
    await pick.getByRole('searchbox').fill('nobody like this')
    await expect(pick).toContainText('Nobody found')
    await pick.getByRole('searchbox').fill(guest)
    await pick.getByText(guest).click()

    const pay = page.getByRole('dialog', { name: 'Record payment' })
    await expect(pay).toContainText(guest)
    await pay.getByRole('button', { name: 'Back' }).click()
    await expect(pick).toBeVisible()
    await pick.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
