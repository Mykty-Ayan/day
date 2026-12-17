/**
 * Home as in the mockup: the header names the company, each row says what is
 * owed and whether the deposit came in, and a row's check-in or check-out ends
 * on a "done" screen. After a check-out, "Schedule cleaning" gives the cleaning
 * the server put on the flat to the only maid.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { futureDate as day } from '../fixtures/test-data'

const ARRIVING = {
  id: 'e2e-arriving', status: 'confirmed', rental_mode: 'daily', guest_name: 'Айгерим К.',
  property_id: 'flat-89', property_name: 'Двухкомнатная на 10 этаже', property_internal_name: '89',
  check_in: `${day(0)}T14:00:00`, check_out: `${day(2)}T12:00:00`,
  total_price: 54000, paid_amount: 20000, orders_due: 0, deposit_owed: 10000,
}
const LEAVING = {
  id: 'e2e-leaving', status: 'checked_in', rental_mode: 'daily', guest_name: 'Тимур А.',
  property_id: 'flat-28', property_name: 'Уютная с балконом', property_internal_name: '28',
  check_in: `${day(-3)}T14:00:00`, check_out: `${day(0)}T12:00:00`,
  total_price: 75000, paid_amount: 75000, orders_due: 0, deposit_owed: 0,
}

test('rows carry the debt and the deposit; check-in and check-out end on a done screen, then the cleaning', async ({
  page,
  authTokens,
}) => {
  const statuses: string[] = []
  const assigned: string[] = []
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 'me', email: 'e2e@day', company_id: 'c', role: 'owner', is_active: true, company_name: 'E2E Apartments' } }),
  )
  await page.route('**/api/v1/bookings/today?*', (route) =>
    route.fulfill({ json: { check_ins: [ARRIVING], check_outs: [LEAVING], in_house: [LEAVING] } }),
  )
  await page.route('**/api/v1/bookings?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 50, pages: 0 } }))
  await page.route('**/api/v1/bookings/*/status', (route) => {
    statuses.push(route.request().postDataJSON().target_status)
    route.fulfill({ json: {} })
  })
  await page.route('**/api/v1/users/cleaners', (route) => route.fulfill({ json: [{ id: 'maid-1', full_name: 'Гульнар', email: 'g@e2e' }] }))
  await page.route('**/api/v1/cleaning?*', (route) =>
    route.fulfill({
      json: {
        items: [{ id: 'task-1', booking_id: LEAVING.id, status: 'pending', cleaner_id: null, scheduled_time: '12:00:00' }],
        total: 1, page: 1, per_page: 50, pages: 1,
      },
    }),
  )
  await page.route('**/api/v1/cleaning/*/assign', (route) => {
    assigned.push(route.request().postDataJSON().cleaner_id)
    route.fulfill({ json: {} })
  })
  page.on('dialog', (dialog) => dialog.accept())
  await openMiniApp(page, authTokens)

  await expect(page.getByText('E2E Apartments')).toBeVisible()
  const arrivals = page.getByRole('region', { name: 'Arriving today' })
  await expect(arrivals.getByRole('heading')).toHaveText('Arriving today · 1')
  await expect(arrivals).toContainText(/89 · Двухкомнатная на 10 этаже · check-in from (14:00|02:00 PM)/)
  await expect(arrivals.getByText(/^owes 34\D?000\s₸ · deposit not received$/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Leaving today' }).getByText('paid', { exact: true })).toBeVisible()

  await arrivals.getByRole('button', { name: 'Check in', exact: true }).click()
  const checkedIn = page.getByRole('dialog', { name: 'Check-in recorded' })
  await expect(checkedIn.getByText(/^Айгерим К\. · 89\s+check-out /)).toBeVisible()
  await checkedIn.getByRole('button', { name: 'Go home' }).click()
  await expect(checkedIn).toBeHidden()

  await page.getByRole('region', { name: 'Leaving today' }).getByRole('button', { name: 'Check out', exact: true }).click()
  const checkedOut = page.getByRole('dialog', { name: 'Check-out recorded' })
  await expect(checkedOut.getByText('Тимур А. · 28')).toBeVisible()
  await checkedOut.getByRole('button', { name: 'Schedule cleaning' }).click()
  const cleaned = page.getByRole('dialog', { name: 'Cleaning scheduled' })
  await expect(cleaned.getByText(/^Property 28, today after 12:00\.\s+The cleaner will see it in "My cleanings"\.$/)).toBeVisible()
  // The check-out's own cleaning, not a second one, to the only maid.
  expect(statuses).toEqual(['checked_in', 'checked_out'])
  expect(assigned).toEqual(['maid-1'])
})

test('the home screen renders with no two children under one key (the booking card and the flat sheet are siblings)', async ({ page, authTokens }) => {
  const errors: string[] = []
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 'me', email: 'e2e@day', company_id: 'c', role: 'owner', is_active: true, company_name: 'E2E Apartments' } }),
  )
  await page.route('**/api/v1/bookings/today?*', (route) => route.fulfill({ json: { check_ins: [], check_outs: [], in_house: [] } }))
  await page.route('**/api/v1/bookings?*', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, per_page: 50, pages: 0 } }))
  await openMiniApp(page, authTokens)
  await expect(page.getByText('E2E Apartments')).toBeVisible()
  expect(errors.filter((text) => text.includes('same key'))).toEqual([])
})
