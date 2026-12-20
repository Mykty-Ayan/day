/**
 * Day's admin, «Хозяева»: staff decide who is in the common catalogue. A staff user cannot be
 * registered, so /auth/me and /day/* are answered here; the server's side is tested in pytest.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'

const HOSTS = [
  { company_id: 'c-saryarka', company_name: 'Saryarka Stay', site_title: 'Saryarka', site_slug: 'saryarka-stay', flats: 4, state: 'pending', note: null, at: '2026-12-19T10:00:00' },
  { company_id: 'c-nur', company_name: 'Nur Residence', site_title: 'Nur', site_slug: 'nur-residence', flats: 2, state: 'pending', note: null, at: '2026-12-20T10:00:00' },
  { company_id: 'c-altyn', company_name: 'Altyn Home', site_title: 'Altyn', site_slug: 'altyn-home', flats: 6, state: 'approved', note: null, at: '2026-12-11T10:00:00' },
  { company_id: 'c-tau', company_name: 'Tau Suite', site_title: 'Tau', site_slug: 'tau-suite', flats: 1, state: 'refused', note: 'No photos and no city', at: '2026-12-15T10:00:00' },
]

const me = (extra: object) => ({
  id: 'staff', email: 'staff@daiynsolutions.com', company_id: 'day', role: 'owner', is_active: true,
  two_factor_enabled: true, telegram_linked: true, company_name: 'Day', ...extra,
})

async function asStaff(page: Page, { hosts = HOSTS, staff = true }: { hosts?: unknown; staff?: boolean } = {}) {
  const decisions: { path: string; body: unknown }[] = []
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me({ is_day_staff: staff }) }))
  await page.route('**/api/v1/day/announcements**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/day/hosts', (route) => route.fulfill({ json: hosts }))
  await page.route('**/api/v1/day/hosts/*/*', (route) => {
    decisions.push({ path: new URL(route.request().url()).pathname.replace('/api/v1', ''), body: route.request().postDataJSON() })
    return route.fulfill({ status: 204 })
  })
  return decisions
}

test('staff land in the admin, see only its menu, and the three groups of hosts', async ({ page }) => {
  await asStaff(page)
  await page.goto('/bookings/today')
  await expect(page).toHaveURL(/\/admin$/)
  await page.getByRole('navigation').getByRole('link', { name: 'Hosts' }).click()
  await expect(page).toHaveURL(/\/admin\/hosts$/)

  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hosts')
  for (const group of ['Waiting for a check · 2', 'In the catalogue · 1', 'Refused · 1']) {
    await expect(page.getByRole('heading', { level: 2, name: group })).toBeVisible()
  }
  const tau = page.getByRole('listitem').filter({ hasText: 'Tau Suite' })
  await expect(tau).toContainText('Reason: No photos and no city')
  await expect(tau).toContainText('1 property')
  // Nothing of a host's cabinet: no «Create», no search, three links in the menu.
  await expect(page.getByRole('button', { name: 'Create' })).toHaveCount(0)
  await expect(page.getByPlaceholder(/Guest, phone or property/)).toHaveCount(0)
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(3)
})

test('approving is one click; refusing asks for the reason and sends it; hiding asks too', async ({ page }) => {
  const decisions = await asStaff(page)
  await page.goto('/admin/hosts')

  const saryarka = page.getByRole('listitem').filter({ hasText: 'Saryarka Stay' })
  await saryarka.getByRole('button', { name: 'Approve' }).click()
  await expect.poll(() => decisions.length).toBe(1)
  expect(decisions[0]).toEqual({ path: '/day/hosts/c-saryarka/approve', body: null })

  const nur = page.getByRole('listitem').filter({ hasText: 'Nur Residence' })
  await nur.getByRole('button', { name: 'Refuse' }).click()
  const reason = nur.getByRole('textbox', { name: 'Reason for refusing' })
  const send = nur.getByRole('button', { name: 'Refuse' }).last()
  await expect(send).toBeDisabled()
  await reason.fill('  The properties have no city  ')
  await send.click()
  await expect.poll(() => decisions.length).toBe(2)
  expect(decisions[1]).toEqual({ path: '/day/hosts/c-nur/refuse', body: { note: 'The properties have no city' } })

  // An approved host is hidden with a reason too; a refused one can be approved again.
  const altyn = page.getByRole('listitem').filter({ hasText: 'Altyn Home' })
  await altyn.getByRole('button', { name: 'Hide from the catalogue' }).click()
  await altyn.getByRole('textbox', { name: 'Reason' }).fill('Photos of another flat')
  await altyn.getByRole('button', { name: 'Hide from the catalogue' }).last().click()
  await expect.poll(() => decisions.length).toBe(3)
  expect(decisions[2]).toEqual({ path: '/day/hosts/c-altyn/refuse', body: { note: 'Photos of another flat' } })
  await expect(page.getByRole('listitem').filter({ hasText: 'Tau Suite' }).getByRole('button', { name: 'Approve' })).toBeVisible()
})

test('a staff member without two-factor is told how to turn it on', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me({ is_day_staff: true, two_factor_enabled: false }) }))
  await page.route('**/api/v1/day/hosts', (route) => route.fulfill({ status: 403, json: { detail: { code: 'two_factor_required' } } }))
  await page.goto('/admin/hosts')
  await expect(page.getByRole('heading', { name: 'Turn on sign-in with a Telegram code' })).toBeVisible()
  await page.getByRole('link', { name: 'Open settings' }).click()
  await expect(page).toHaveURL(/\/settings$/)
})

test('a host who opens the admin is sent to their own cabinet', async ({ page }) => {
  await asStaff(page, { staff: false })
  await page.goto('/admin/hosts')
  await expect(page).toHaveURL(/\/bookings\/today$/)
})

test('on a phone the admin has no «Create» and does not scroll sideways', async ({ page }) => {
  await asStaff(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/hosts')
  await expect(page.getByRole('heading', { level: 2, name: 'Waiting for a check · 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false)
})
