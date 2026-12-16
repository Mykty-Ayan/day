/**
 * Closing a flat's nights without a booking: the flat's page closes and reopens
 * them, the chessboard shows them, and the booking calendar keeps a stay off them.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { calendarDay, createTestProperty, futureDate, API_BASE } from '../fixtures/test-data'

test('closed nights are set on the flat page and kept off by the booking calendar', async ({ page, request }) => {
  const data = createTestProperty()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${id}/pricing`, {
    data: { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const [first, out] = [futureDate(3), futureDate(5)]

  await page.goto(`/properties/${id}?tab=blocks`)
  await page.getByRole('button', { name: 'Close dates', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Close dates' })
  await page.locator('#block-range').click()
  await (await calendarDay(page, first)).click()
  await (await calendarDay(page, out)).click()
  await expect(page.locator('#block-range')).not.toContainText('First night')
  // The nights themselves, not the morning after the last one.
  await expect(panel).toContainText('2 nights')
  await panel.getByRole('button', { name: 'repairs', exact: true }).click()
  await expect(panel.getByPlaceholder('Reason, e.g. "repairs"')).toHaveValue('repairs')
  await panel.getByPlaceholder('Reason, e.g. "repairs"').fill('Plumber visit')
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/properties/${id}/blocks`))
  await panel.getByRole('button', { name: 'Close dates', exact: true }).click()
  expect((await saved).status()).toBe(201)
  await expect(panel).toBeHidden()
  const blocks = page.getByRole('region', { name: 'Closed dates' })
  await expect(blocks.getByText('Plumber visit', { exact: true })).toBeVisible()
  await expect(blocks).toContainText('2 nights')

  // The booking calendar: the closed nights cannot start a stay.
  await page.goto(`/bookings/new?property_id=${id}`)
  await expect(page.locator('#create-property')).toContainText(data.internal_name)
  await page.locator('#create-date-range').click()
  await expect(await calendarDay(page, first)).toBeDisabled()
  await expect(await calendarDay(page, out)).toBeEnabled()
  await page.keyboard.press('Escape')

  // Reopen from the flat page.
  await page.goto(`/properties/${id}?tab=blocks`)
  await page.getByRole('button', { name: 'Reopen dates' }).first().click()
  const removed = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes(`/properties/${id}/blocks/`))
  await page.getByRole('button', { name: 'Reopen dates' }).last().click()
  expect((await removed).status()).toBe(204)
  await expect(page.getByText('No closed dates.')).toBeVisible()
  const left = await (await request.get(`${API_BASE}/properties/${id}/blocks`, { params: { date_from: first, date_to: out } })).json()
  expect(left).toEqual([])
})

// The chessboard's days are the browser's local days.
const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

async function closedFlat(
  request: import('@playwright/test').APIRequestContext,
  start: string,
  end: string,
  reason: string,
  extra: Record<string, unknown> = {},
) {
  // First in the chessboard, whose rows go by internal name: the flats of past runs
  // stay (a flat is not deleted), and a newer name sorts before them all.
  const newest = String(1e13 - Date.now()).padStart(13, '0')
  const data = createTestProperty({ internal_name: `000-0-${newest}-${Math.random().toString(36).slice(2, 6)}` })
  const { id } = await (await request.post(`${API_BASE}/properties`, { data: { ...data, ...extra } })).json()
  await request.post(`${API_BASE}/properties/${id}/status`, { data: { target_status: 'active' } })
  const block = await request.post(`${API_BASE}/properties/${id}/blocks`, { data: { start_date: start, end_date: end, reason } })
  expect(block.status(), await block.text()).toBe(201)
  return data.internal_name
}

test('the chessboard sends nights clear of a block to the form, and names the block for nights over it', { tag: '@desktop' }, async ({ page, request }) => {
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return d
  }
  const reason = `Closed ${Date.now()}`
  const name = await closedFlat(request, local(day(10)), local(day(12)), reason)
  const cell = (d: Date) => page.getByRole('button', { name: new RegExp(`^${name}, \\S+ ${d.getDate()} ${MONTHS[d.getMonth()]}$`) })

  // Nights after the block: straight to the form, the guest leaving the morning after the last.
  await page.goto('/properties/gantt')
  await cell(day(14)).click()
  await cell(day(16)).click()
  await page.waitForURL((url) => url.searchParams.get('check_in') === local(day(14)) && url.searchParams.get('check_out') === local(day(17)))

  // Nights over the block: the panel says which are closed, and why; nothing is booked.
  await page.goto('/properties/gantt')
  await cell(day(8)).click()
  await cell(day(12)).click()
  const panel = page.getByRole('dialog', { name: 'New booking' })
  await expect(panel).toContainText(reason)
  await page.keyboard.press('Escape')

  // Nights up to the block: the stay ends on the morning of its first closed night.
  await cell(day(8)).click()
  await cell(day(9)).click()
  await page.waitForURL((url) => url.searchParams.get('check_in') === local(day(8)) && url.searchParams.get('check_out') === local(day(10)))
})

test('an hourly flat is booked by the hour on a block\'s last day, and the block opens its own panel', { tag: '@desktop' }, async ({ page, request }) => {
  // Closed from the 10th to the 12th: the 12th is free by the hour.
  const day = (offset: number) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    return d
  }
  const reason = `Hourly ${Date.now()}`
  const name = await closedFlat(request, local(day(10)), local(day(12)), reason, { rental_mode: 'hourly' })
  const cell = (d: Date) => page.getByRole('button', { name: new RegExp(`^${name}, \\S+ ${d.getDate()} ${MONTHS[d.getMonth()]}$`) })

  await page.goto('/properties/gantt')
  await page.getByRole('button', { name: `Closed: ${reason}` }).click()
  await expect(page.getByRole('dialog', { name: 'Closed' })).toContainText(reason)
  await page.keyboard.press('Escape')

  await cell(day(12)).click()
  await page.waitForURL((url) => url.searchParams.get('check_in')?.startsWith(`${local(day(12))}T`) ?? false)
})

test('a block that starts on the last day shown is drawn', { tag: '@desktop' }, async ({ page, request }) => {
  // The chessboard shows last month to the end of next month.
  const now = new Date()
  const last = new Date(now.getFullYear(), now.getMonth() + 2, 0)
  const reason = `Edge ${Date.now()}`
  await closedFlat(request, local(last), local(new Date(last.getFullYear(), last.getMonth(), last.getDate() + 2)), reason)
  await page.goto('/properties/gantt')
  await expect(page.getByRole('button', { name: `Closed: ${reason}` })).toBeAttached()
})

test('the flat page closes no further ahead than it lists', async ({ page, request }) => {
  // The card lists a year ahead: a block past that could not be seen or reopened.
  const data = createTestProperty()
  const { id } = await (await request.post(`${API_BASE}/properties`, { data })).json()
  const horizon = new Date()
  horizon.setDate(horizon.getDate() + 366)
  const past = new Date(horizon)
  past.setDate(past.getDate() + 1)

  await page.goto(`/properties/${id}?tab=blocks`)
  await page.getByRole('button', { name: 'Close dates', exact: true }).click()
  await page.locator('#block-range').click()
  // Whole in the window: where a scrollbar takes room, the panel's calendar ran off its right edge.
  await expect(page.locator('[data-radix-popper-content-wrapper]').getByRole('button', { name: 'Go to the Next Month' })).toBeInViewport({ ratio: 1 })
  await expect(await calendarDay(page, local(horizon))).toBeEnabled()
  await expect(await calendarDay(page, local(past))).toBeDisabled()
})
