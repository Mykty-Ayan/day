/**
 * The owner keeps the minibar's stock: a product, a purchase (which is also an
 * expense «Minibar»), a write-off with its reason, and the product's history.
 * Services live on the same page, apart from the goods: no stock, their limits
 * in words, and their orders read as done, not delivered.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

test('the owner adds a product, buys it in, writes one off and reads the history', async ({ page, request }) => {
  await page.goto('/inventory')
  await page.getByRole('button', { name: 'Add product' }).click()
  const panel = page.getByRole('dialog', { name: 'New product' })
  await panel.locator('#product-name').fill('Кола 0,5')
  await panel.locator('#product-category').fill('Напитки')
  await panel.locator('#product-price').fill('1.001')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(panel.getByRole('alert')).toHaveText('Enter the price: from 0, at most two decimals')
  await panel.locator('#product-price').fill('800')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Product saved')).toBeVisible()
  await expect(panel).toHaveCount(0)

  const row = page.getByTestId('product-row').filter({ hasText: 'Кола 0,5' })
  await expect(row.getByTestId('product-stock')).toHaveText('0 pcs')
  // The row opens the product's stock in a panel.
  await row.getByRole('button', { name: /^Кола 0,5/ }).click()
  const stock = page.getByRole('dialog', { name: 'Кола 0,5' })
  await stock.locator('#movement-quantity').fill('24')
  await stock.locator('#movement-cost').fill('350')
  await stock.getByRole('button', { name: 'Record' }).click()
  await expect(stock.getByTestId('sheet-stock')).toHaveText('24 pcs')

  await stock.getByRole('radio', { name: 'Write-off' }).click()
  await stock.locator('#movement-quantity').fill('2')
  await stock.getByRole('button', { name: 'Record' }).click()
  await expect(stock.getByRole('alert')).toHaveText('Say why the stock changes')
  await stock.locator('#movement-note').fill('Разбили')
  await stock.getByRole('button', { name: 'Record' }).click()
  await expect(stock.getByTestId('sheet-stock')).toHaveText('22 pcs')
  const history = stock.getByRole('list', { name: 'History' })
  await expect(history.getByRole('listitem')).toHaveCount(2)
  await expect(history.getByRole('listitem').first()).toContainText('Разбили')
  await page.keyboard.press('Escape')
  await expect(row.getByTestId('product-stock')).toHaveText('22 pcs')

  const expenses = await (await request.get(`${API_BASE}/expenses`, { params: { category: 'minibar' } })).json()
  expect(expenses.map((e: { amount: number }) => e.amount)).toEqual([8400])
})

test('a product below its threshold is red and on the list of what to buy', async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/inventory/products`, { data: { name: 'Вода', price: 300 } })
  const water = await made.json()
  await request.post(`${API_BASE}/inventory/products/${water.id}/movements`, {
    data: { kind: 'purchase', quantity: 4, unit_cost: 0 },
  })

  await page.goto('/inventory')
  const row = page.getByTestId('product-row').filter({ hasText: 'Вода' })
  await expect(row.getByTestId('product-stock')).not.toHaveClass(/text-danger/)
  await expect(page.getByRole('region', { name: 'What to buy' })).toHaveCount(0)
  await row.getByRole('button', { name: 'Edit product: Вода' }).click()
  const panel = page.getByRole('dialog', { name: 'Вода' })
  await panel.locator('#product-par').fill('10')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(row.getByTestId('product-stock')).toHaveClass(/text-danger/)
  await expect(page.getByRole('region', { name: 'What to buy' })).toContainText('+6 pcs (have 4, threshold 10)')
})

test('an archived product leaves the list, after asking', async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/inventory/products`, { data: { name: 'Старый сок', price: 700 } })
  expect(made.ok(), await made.text()).toBeTruthy()

  await page.goto('/inventory')
  const row = page.getByTestId('product-row').filter({ hasText: 'Старый сок' })
  await row.getByRole('button', { name: 'Edit product: Старый сок' }).click()
  await page.getByRole('dialog', { name: 'Старый сок' }).getByRole('button', { name: 'Archive' }).click()
  await page.getByRole('dialog', { name: 'Archive the product?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog', { name: 'Старый сок' })).toBeVisible()

  await page.getByRole('dialog', { name: 'Старый сок' }).getByRole('button', { name: 'Archive' }).click()
  await page.getByRole('dialog', { name: 'Archive the product?' }).getByRole('button', { name: 'Archive' }).click()
  await expect(page.getByText('No products yet')).toBeVisible()
})

test("the owner reads guests' orders by status", async ({ page, request }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const product = await (await request.post(`${API_BASE}/inventory/products`, { data: { name: 'Кола 0,5', price: 800 } })).json()
  await request.post(`${API_BASE}/inventory/products/${product.id}/movements`, {
    data: { kind: 'purchase', quantity: 5, unit_cost: 0 },
  })
  const made = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { guest_name: 'Жалгас', check_in: futureDate(0), check_out: futureDate(2) }),
  })
  const booking = await made.json()
  await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { status: 'confirmed' } })
  const code = booking.guest_url.split('/').pop()
  for (const quantity of [2, 1]) {
    const placed = await request.post(`${API_BASE}/public/guest/${code}/orders`, {
      data: { items: [{ product_id: product.id, quantity }], note: 'без льда' },
    })
    expect(placed.status(), await placed.text()).toBe(201)
  }
  const [second, first] = await (await request.get(`${API_BASE}/guest-orders`)).json()
  await request.post(`${API_BASE}/guest-orders/${second.id}/cancel`)
  const tab = await request.post(`${API_BASE}/guest-orders/${first.id}/deliver`, { data: { payment_status: 'on_booking' } })
  expect(tab.ok(), await tab.text()).toBeTruthy()

  await page.goto('/inventory')
  const orders = page.getByTestId('guest-order')
  await expect(orders).toHaveCount(2)
  await expect(orders.first()).toContainText('#2')
  await expect(orders.first()).toContainText('cancelled')
  // A slow answer for another status: the list stays on screen meanwhile, it does not blink empty.
  let release!: () => void
  const answered = new Promise<void>((done) => { release = done })
  await page.route((url) => url.pathname.endsWith('/guest-orders') && url.searchParams.get('status') === 'delivered', async (route) => {
    await answered
    await route.continue()
  })
  await page.getByRole('radio', { name: 'Done' }).click()
  await page.waitForTimeout(300)
  await expect(orders).toHaveCount(2)
  release()
  await expect(orders).toHaveCount(1)
  await expect(orders.first()).toContainText('on the tab')
  await expect(orders.first()).toContainText('by invoice')
  await expect(orders.first()).toContainText('Кола 0,5 × 2')
  await expect(orders.first()).toContainText('«без льда»')
})

/** A service's day as its order's line writes it: 17.12. */
const dayMonth = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`

test('the owner adds a service by the night with a limit and a lead time', async ({ page, request }) => {
  await request.post(`${API_BASE}/inventory/products`, { data: { name: 'Кола 0,5', price: 800 } })
  await page.goto('/inventory')
  await page.getByRole('button', { name: 'Add service' }).click()
  const panel = page.getByRole('dialog', { name: 'New service' })
  await panel.locator('#service-name').fill('Проектор')
  await panel.locator('#service-description').fill('С экраном и колонкой')
  await panel.locator('#service-price').fill('5000')
  await panel.getByRole('radio', { name: 'Every night' }).click()
  await panel.locator('#service-limit').fill('1')
  await panel.locator('#service-lead').fill('12')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Service saved')).toBeVisible()

  const services = page.getByRole('region', { name: 'Services' })
  await expect(services.getByTestId('service-details')).toHaveText(
    /^5,000\s₸ per night · 1\sper night across all properties · order 12\sh before check-in$/,
  )
  await expect(page.getByTestId('product-row')).toHaveText([/Кола 0,5/])
  const sent = await (await request.get(`${API_BASE}/inventory/products`, { params: { kind: 'service' } })).json()
  expect(sent).toMatchObject([{ kind: 'service', description: 'С экраном и колонкой', per_night: true, daily_limit: 1, lead_hours: 12 }])
})

test("a service's row opens its panel, and an edit shows in the row", async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/inventory/products`, {
    data: { name: 'Оформление к свиданию', price: 5000, kind: 'service', lead_hours: 12 },
  })
  expect(made.ok(), await made.text()).toBeTruthy()

  await page.goto('/inventory')
  const row = page.getByTestId('service-row').filter({ hasText: 'Оформление к свиданию' })
  await expect(row).toContainText(/5,000\s₸ once · order 12\sh before check-in/)
  await row.getByRole('button').click()
  const panel = page.getByRole('dialog', { name: 'Оформление к свиданию' })
  await expect(panel.locator('#service-lead')).toHaveValue('12')
  await panel.locator('#service-price').fill('6000')
  await panel.locator('#service-lead').fill('')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(panel).toHaveCount(0)
  await expect(row.getByTestId('service-details')).toHaveText(/^6,000\s₸ once$/)
})

test('an order of services reads as a service: its days, and done instead of delivered', async ({ page, request }) => {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const projector = await (
    await request.post(`${API_BASE}/inventory/products`, { data: { name: 'Проектор', price: 5000, kind: 'service', per_night: true } })
  ).json()
  // Tomorrow: the service covers the stay's nights whatever the company's clock says today.
  const [arrive, leave] = [futureDate(1), futureDate(3)]
  const booking = await (
    await request.post(`${API_BASE}/bookings`, { data: createTestBooking(flat.id, { check_in: arrive, check_out: leave }) })
  ).json()
  await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { status: 'confirmed' } })
  const placed = await request.post(`${API_BASE}/public/guest/${booking.guest_url.split('/').pop()}/orders`, {
    data: { items: [{ product_id: projector.id, quantity: 1 }] },
  })
  expect(placed.status(), await placed.text()).toBe(201)
  const [order] = await (await request.get(`${API_BASE}/guest-orders`)).json()
  // By its invoice: confirmed, then paid, and so accepted.
  await request.post(`${API_BASE}/guest-orders/${order.id}/accept`)
  const paid = await request.post(`${API_BASE}/guest-orders/${order.id}/paid`, { data: { payment_method: 'kaspi' } })
  expect(paid.ok(), await paid.text()).toBeTruthy()

  // The booking's own page names it too, paid apart from the stay as it is.
  await page.goto(`/bookings/${booking.id}`)
  const onCard = page.getByRole('region', { name: 'Orders' })
  await expect(onCard).toContainText(`Проектор, ${dayMonth(arrive)}–${dayMonth(leave)}`)
  await expect(onCard).toContainText('10,000 ₸')
  await expect(onCard).toContainText('accepted')

  await page.goto('/inventory')
  const line = page.getByTestId('guest-order')
  await expect(line).toContainText(`Проектор, ${dayMonth(arrive)}–${dayMonth(leave)}`)
  await expect(line).toContainText('accepted')
  await expect(line).not.toContainText('on its way')
  const done = await request.post(`${API_BASE}/guest-orders/${order.id}/deliver`, { data: {} })
  expect(done.ok(), await done.text()).toBeTruthy()
  await page.getByRole('radio', { name: 'Done' }).click()
  await expect(line).toHaveCount(1)
  await expect(line).toContainText('done')
  await expect(line).not.toContainText('delivered')
})
