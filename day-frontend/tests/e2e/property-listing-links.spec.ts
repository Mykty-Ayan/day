/**
 * The owner types the flat's listing links (one per line) in the panel the pencil of the
 * listings card opens, on the Calendars tab; the card lists them, and the API hands them
 * to the CRM.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { createTestProperty, API_BASE } from '../fixtures/test-data'
import { openBlock } from '../fixtures/property-ui'
import type { Page } from '@playwright/test'

/** The Calendars tab, loaded: its calendars and Day's link come a moment later and push
 *  the listings card down, so a tap made before lands where its pencil was. */
async function calendarsTab(page: Page, id: string) {
  await page.goto(`/properties/${id}?tab=calendars`)
  await expect(page.getByText('No calendars yet', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy link', exact: true })).toBeEnabled()
}

test('listing links typed in the form are saved and shown on the flat page', async ({ page, request }) => {
  const created = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  const { id } = await created.json()
  try {
    await calendarsTab(page, id)
    const panel = await openBlock(page, 'Listings on platforms')
    // The pencil opens the listings alone: the fields are in sight, not under the flat's names.
    const links = panel.locator('#listing-urls')
    await expect(links).toBeInViewport()
    await expect(panel.getByText('Public name', { exact: true })).toHaveCount(0)
    await links.fill('krisha.kz/a/show/1016268703')
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(panel.getByText('One link per line, each starting with http:// or https://')).toBeVisible()

    await links.fill(' https://krisha.kz/a/show/1016268703 \n\nhttps://www.booking.com/hotel/kz/studio.html')
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(panel).toBeHidden()

    await expect(page.getByRole('link', { name: 'krisha.kz/a/show/1016268703' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'booking.com/hotel/kz/studio.html' })).toBeVisible()
    const saved = await (await request.get(`${API_BASE}/properties/${id}`)).json()
    expect(saved.listing_urls).toEqual([
      'https://krisha.kz/a/show/1016268703',
      'https://www.booking.com/hotel/kz/studio.html',
    ])
  } finally {
    await request.delete(`${API_BASE}/properties/${id}`)
  }
})

test('the nightly and the hourly Krisha listings are saved apart, and one link is not both', async ({ page, request }) => {
  const created = await request.post(`${API_BASE}/properties`, { data: createTestProperty() })
  const { id } = await created.json()
  const nightly = 'https://krisha.kz/a/show/1016268703'
  const hourly = 'https://krisha.kz/a/show/1016268799'
  try {
    await calendarsTab(page, id)
    const panel = await openBlock(page, 'Listings on platforms')
    await panel.locator('#listing-urls').fill(nightly)
    await panel.locator('#hourly-listing-urls').fill(nightly)
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(panel.getByText('One link cannot be both a nightly and an hourly listing')).toBeVisible()

    await panel.locator('#hourly-listing-urls').fill(hourly)
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(panel).toBeHidden()

    await expect(page.getByText('Hourly listings', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'krisha.kz/a/show/1016268799' })).toBeVisible()
    const saved = await (await request.get(`${API_BASE}/properties/${id}`)).json()
    expect([saved.listing_urls, saved.hourly_listing_urls]).toEqual([[nightly], [hourly]])
  } finally {
    await request.delete(`${API_BASE}/properties/${id}`)
  }
})
