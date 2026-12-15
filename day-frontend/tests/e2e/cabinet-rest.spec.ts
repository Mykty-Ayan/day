/**
 * Money, the site and the settings, from the interface audit of 13 Dec:
 * - at 320px nothing on the site page or in the sources table reaches past the screen;
 * - a period's totals are whole tenge;
 * - the trend line is one Tab stop, its points walked by the arrows;
 * - the table of objects sorts from the keyboard.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'

const summary = {
  total_revenue: 1064372.22,
  total_expenses: 0,
  total_profit: 1064372.22,
  total_commission: 18645,
  overall_adr: 12835,
  overall_occupancy_rate: 56.6,
  total_bookings: 27,
  properties_count: 2,
  by_source: [
    { source: 'direct', revenue: 1064372.22, commission: 0, bookings: 23 },
    { source: 'booking', revenue: 124300, commission: 18645, bookings: 4 },
  ],
  expenses_by_category: [],
}
const property = (id: string, name: string, revenue: number) => ({
  property_id: id,
  property_name: name,
  property_internal_name: name,
  revenue,
  room_revenue: revenue,
  other_income: 0,
  expenses: 0,
  profit: revenue,
  adr: 10000,
  revpar: 5000,
  occupancy_rate: 50,
  booked_nights: 10,
  available_nights: 20,
  by_night_bookings: 3,
  hourly_bookings: 0,
  avg_stay_duration: 3,
})
const day = (n: number) => ({
  period_start: `2026-11-0${n}`,
  period_label: `Nov 0${n}`,
  revenue: n * 1000,
  bookings_count: 1,
  booked_nights: 1,
  occupancy_rate: 10,
})

async function analytics(page: Page) {
  await page.route('**/api/v1/analytics/metrics?*', (route) =>
    route.fulfill({
      json: {
        summary,
        properties: [property('a', 'Alpha', 300000), property('b', 'Beta', 900000)],
        date_from: '2026-11-01',
        date_to: '2026-11-05',
      },
    }),
  )
  await page.route('**/api/v1/analytics/time-series?*', (route) =>
    route.fulfill({ json: { data: [day(1), day(2), day(3), day(4)], granularity: 'day', date_from: '2026-11-01', date_to: '2026-11-05' } }),
  )
}

/** Boxes in the page's main part whose right edge is past the screen, outside a scrolling strip. */
async function pastTheEdge(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll('main *')]
      .filter((el) => el.getBoundingClientRect().right > width + 1 && !el.closest('.overflow-x-auto'))
      .map((el) => `${el.tagName} ${(el.textContent ?? '').trim().slice(0, 40)}`)
      .slice(0, 5)
  })
}

test('at 320px the site page and the sources table stay on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/site')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await pastTheEdge(page)).toEqual([])

  await analytics(page)
  await page.goto('/analytics')
  await expect(page.getByRole('region', { name: 'Revenue by source' })).toBeVisible()
  expect(await pastTheEdge(page)).toEqual([])
  // Whole tenge for a period's total.
  await expect(page.getByText('1,064,372 ₸').first()).toBeVisible()
  await expect(page.getByText('1,064,372.22 ₸')).toHaveCount(0)
})

test('the trend is one Tab stop; the arrows walk its points', async ({ page }) => {
  await analytics(page)
  await page.goto('/analytics')
  const points = page.getByTestId('revenue-chart').getByTestId('trend-point')
  await expect(points).toHaveCount(4)
  expect(await points.evaluateAll((all) => all.filter((p) => (p as HTMLElement).tabIndex === 0).length)).toBe(1)
  await points.last().focus()
  await page.keyboard.press('ArrowLeft')
  await expect(points.nth(2)).toBeFocused()
  await page.keyboard.press('Home')
  await expect(points.first()).toBeFocused()
})

test('the table of objects sorts from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await analytics(page)
  await page.goto('/analytics')
  // The objects' table, the one with sort buttons.
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Property' }) })
  const revenue = table.getByRole('button', { name: 'Room revenue', exact: true })
  await revenue.focus()
  await page.keyboard.press('Enter')
  await expect(table.getByRole('columnheader', { name: 'Room revenue', exact: true })).toHaveAttribute('aria-sort', /ascending|descending/)
  const before = await table.getByRole('row').nth(1).textContent()
  await page.keyboard.press('Enter')
  await expect(table.getByRole('row').nth(1)).not.toHaveText(before ?? '')
})
