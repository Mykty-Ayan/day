/**
 * A new booking from home, steps 1 and 2: the dates are tapped in a month
 * calendar (check-in, then check-out), the start by the hour in a grid of hours
 * and minutes, and only then are the free flats asked for.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { futureDate } from '../fixtures/test-data'

const FLAT = {
  property_id: '00000000-0000-0000-0000-0000000000b1',
  name: 'Studio by the park',
  internal_name: 'B1',
  rental_mode: 'daily',
  rooms: 1,
  beds: 1,
  max_guests: 2,
  bathrooms: 1,
  total_price: 36000,
  price_error: null,
}

/** Answers every availability question with one free flat and keeps what was asked. */
async function freeFlat(page: Page): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = []
  await page.route('**/api/v1/bookings/availability?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    asked.push(params)
    route.fulfill({
      json: { check_in: params.get('check_in'), check_out: params.get('check_out'), rental_mode: params.get('rental_mode'), items: [FLAT] },
    })
  })
  return asked
}

/** Taps a day, turning the month forward until it is shown. */
async function tapDay(page: Page, iso: string) {
  const date = new Date(`${iso}T12:00:00`)
  const label = date.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'long' })
  const day = page.getByRole('button', { name: new RegExp(`^${label}`) })
  for (let turns = 0; turns < 2 && !(await day.isVisible()); turns += 1) {
    await page.getByRole('button', { name: 'Next month' }).click()
  }
  await day.click()
}

test('nights: check-in, then check-out, then the free flats for exactly those dates', async ({ page, authTokens }) => {
  const asked = await freeFlat(page)
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await expect(page.getByText('Step 1 of 4 · when')).toBeVisible()

  const [from, to] = [futureDate(3), futureDate(5)]
  await tapDay(page, from)
  await expect(page.getByText('Now tap the check-out day')).toBeVisible()
  // No stay yet: nothing to look up.
  await expect(page.getByRole('button', { name: 'Show free' })).toBeDisabled()
  await tapDay(page, to)
  await expect(page.getByText(/· 2 night/)).toBeVisible()

  await page.getByRole('button', { name: 'Show free' }).click()
  await expect(page.getByText('Step 2 of 4 · which property')).toBeVisible()
  await expect(page.getByRole('button', { name: /Studio by the park/ })).toBeVisible()
  const last = asked.at(-1)!
  expect([last.get('check_in'), last.get('check_out'), last.get('rental_mode')]).toEqual([from, to, 'daily'])

  // The dates line goes back to the calendar.
  await page.getByRole('button', { name: 'Change dates' }).click()
  await expect(page.getByText('Step 1 of 4 · when')).toBeVisible()
})

test('hours: a day, then the start from the grid of hours and minutes', async ({ page, authTokens }) => {
  const asked = await freeFlat(page)
  await openMiniApp(page, authTokens)
  await page.getByRole('button', { name: 'New booking', exact: true }).click()
  await page.getByRole('button', { name: 'Hours', exact: true }).click()

  const day = futureDate(2)
  await tapDay(page, day)
  await page.getByRole('button', { name: '15', exact: true }).click()
  await page.getByRole('button', { name: ':30', exact: true }).click()
  await page.getByRole('button', { name: 'Show free' }).click()

  await expect(page.getByRole('button', { name: /Studio by the park/ })).toBeVisible()
  const last = asked.at(-1)!
  // Three hours, the default.
  expect([last.get('check_in'), last.get('check_out'), last.get('rental_mode')]).toEqual([
    `${day}T15:30:00`,
    `${day}T18:30:00`,
    'hourly',
  ])
})
