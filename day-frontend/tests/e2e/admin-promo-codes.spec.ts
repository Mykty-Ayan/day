/**
 * Day's admin, «Промокоды Day»: staff make a code, see it in the list, open it, switch it off and on.
 * A staff user cannot be registered, so /auth/me and /day/* are answered here with a small store;
 * the server's side (names, conditions, who may) is tested in pytest.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'

type Code = Record<string, unknown> & { id: string; code: string; is_active: boolean }

const base = {
  discount_fixed: null, book_until: null, stay_from: null, stay_until: null, min_nights: 1,
  max_uses: null, once_per_guest: false, calendar_nights: false, created_at: '2026-12-19T10:00:00', uses: 0, hosts: 0,
}
const ZIMA: Code = { ...base, id: 'p-zima', code: 'ZIMA', discount_percent: '10.00', is_active: true, book_until: '2099-01-31', max_uses: 50, once_per_guest: true, uses: 3, hosts: 1 }
const LETO: Code = { ...base, id: 'p-leto', code: 'LETO', discount_percent: '10.00', is_active: true, book_until: '2020-08-31' }
const OSEN: Code = { ...base, id: 'p-osen', code: 'OSEN15', discount_percent: '15.00', is_active: false, stay_from: '2026-10-01', stay_until: '2026-11-30', min_nights: 2 }
const PARTICIPANTS = [{ company_id: 'c-munar', company_name: 'Munar', site_slug: 'munar', uses: 3 }]

const me = (extra: object) => ({
  id: 'staff', email: 'staff@daiynsolutions.com', company_id: 'day', role: 'owner', is_active: true,
  two_factor_enabled: true, telegram_linked: true, company_name: 'Day', ...extra,
})

/** The staff API in memory. `taken` names answer 409, as the server does for a host's code or a personal code. */
async function asStaff(
  page: Page,
  { staff = true, taken = ['MUNAR10'], participants = PARTICIPANTS }: { staff?: boolean; taken?: string[]; participants?: typeof PARTICIPANTS } = {},
) {
  const codes: Code[] = [ZIMA, LETO, OSEN].map((c) => ({ ...c }))
  const sent: { method: string; body: unknown }[] = []
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me({ is_day_staff: staff }) }))
  await page.route('**/api/v1/day/announcements**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/day/hosts', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/day/promo-codes**', (route) => {
    const request = route.request()
    const id = new URL(request.url()).pathname.split('/promo-codes/')[1]
    const found = codes.find((c) => c.id === id)
    if (request.method() === 'GET' && !id) return route.fulfill({ json: codes })
    if (request.method() === 'GET') return found ? route.fulfill({ json: { ...found, participants } }) : route.fulfill({ status: 404, json: { detail: 'not found' } })
    const body = request.postDataJSON() as Record<string, unknown>
    sent.push({ method: request.method(), body })
    if (request.method() === 'POST') {
      if (taken.includes(String(body.code))) return route.fulfill({ status: 409, json: { detail: 'taken' } })
      const made: Code = { ...base, ...body, id: `p-${String(body.code).toLowerCase()}`, code: String(body.code), is_active: true } as Code
      codes.push(made)
      return route.fulfill({ status: 201, json: made })
    }
    Object.assign(found as Code, body)
    return route.fulfill({ json: found })
  })
  return sent
}

test('staff open «Day promo codes» from the menu: working codes first, the finished ones apart', async ({ page }) => {
  await asStaff(page)
  await page.goto('/admin')
  const menu = page.getByRole('navigation').getByRole('link')
  await expect(menu).toHaveCount(3)
  await menu.nth(2).click()
  await expect(page).toHaveURL(/\/admin\/promo-codes$/)

  await expect(page.getByRole('heading', { level: 1 })).toContainText('Day promo codes')
  const zima = page.getByRole('listitem').filter({ hasText: 'ZIMA' })
  await expect(zima).toContainText('−10 %')
  await expect(zima).toContainText('Working')
  await expect(zima).toContainText('3 of 50')
  await expect(zima).toContainText('One booking per guest')
  await expect(page.getByRole('heading', { level: 2, name: 'Finished and switched off 2' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'LETO' })).toContainText('Expired')
  await expect(page.getByRole('listitem').filter({ hasText: 'OSEN15' })).toContainText('Switched off')
})

test('on a phone each row of the list ends with an arrow, so it reads as a link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await asStaff(page)
  await page.goto('/admin/promo-codes')
  const row = page.getByRole('listitem').filter({ hasText: 'ZIMA' })
  await expect(row).toContainText('ZIMA')
  await expect(row.locator('svg.lucide-chevron-right')).toBeVisible()
})

test('a code is made with the rules of a host’s, a taken name is said at its field', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const sent = await asStaff(page)
  await page.goto('/admin/promo-codes')
  await page.getByRole('button', { name: 'Add promo code' }).first().click()
  const panel = page.getByRole('dialog', { name: 'New Day promo code' })
  await expect(panel.getByText('The terms cannot be changed after the code is made.')).toBeVisible()

  // The host's rules: a wrong field is named at once and nothing is sent.
  await panel.locator('#promo-code').fill('a b')
  await panel.locator('#promo-value').fill('70')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByRole('alert').filter({ hasText: '3 to 32 characters' })).toBeVisible()
  await expect(panel.getByRole('alert').filter({ hasText: 'percent above 0' })).toBeVisible()
  expect(sent).toEqual([])

  // A name a host has: said at the code field, what was typed stays.
  await panel.locator('#promo-code').fill('munar10')
  await panel.locator('#promo-value').fill('10')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  const taken = panel.getByRole('alert').filter({ hasText: 'This name is taken' })
  await expect(taken).toBeVisible()
  // The panel was scrolled down to the button: the sentence is brought into view and the field has the focus.
  await expect(taken).toBeInViewport()
  await expect(panel.locator('#promo-code')).toBeFocused()
  await expect(panel.locator('#promo-value')).toHaveValue('10')

  await panel.locator('#promo-code').fill('vesna')
  await panel.locator('#promo-max-uses').fill('20')
  await panel.locator('#promo-calendar').click()
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel).toHaveCount(0)
  expect(sent.at(-1)?.body).toMatchObject({ code: 'VESNA', discount_percent: '10', max_uses: 20, once_per_guest: false, calendar_nights: true })
  const vesna = page.getByRole('listitem').filter({ hasText: 'VESNA' })
  await expect(vesna).toContainText('−10 %')
  await expect(vesna).toContainText('0 of 20')
})

test('a code’s page shows its terms and hosts, and the code is switched off and on', async ({ page }) => {
  const sent = await asStaff(page)
  await page.goto('/admin/promo-codes')
  await page.getByRole('listitem').filter({ hasText: 'ZIMA' }).getByRole('link').click()
  await expect(page).toHaveURL(/\/admin\/promo-codes\/p-zima$/)

  await expect(page.getByRole('heading', { level: 1 })).toContainText('ZIMA')
  const terms = page.getByRole('region', { name: 'Terms' })
  await expect(terms).toContainText('January 31, 2099')
  await expect(terms).toContainText('yes, across all of Day')
  await expect(terms.getByRole('textbox')).toHaveCount(0)
  const munar = page.getByRole('listitem').filter({ hasText: 'Munar' })
  await expect(munar).toContainText('/munar')
  await expect(munar).toContainText('3 bookings')
  await expect(page.getByText('You do not see sums, guests, numbers or the bookings themselves')).toBeVisible()

  await terms.getByRole('button', { name: 'Switch off' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Switched off')
  expect(sent.at(-1)).toEqual({ method: 'PATCH', body: { is_active: false } })
  await terms.getByRole('button', { name: 'Switch on' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Working')
  expect(sent.at(-1)).toEqual({ method: 'PATCH', body: { is_active: true } })

  // The menu keeps «Day promo codes» lit on the code's page, and back leads to the list.
  await page.getByRole('link', { name: 'Day promo codes' }).first().click()
  await expect(page).toHaveURL(/\/admin\/promo-codes$/)
})

test('a code with bookings and no hosts now says the bookings are of hosts that left', async ({ page }) => {
  await asStaff(page, { participants: [] })
  await page.goto('/admin/promo-codes/p-zima')
  await expect(page.getByText('No host takes part now. The bookings in the total are of hosts that left.')).toBeVisible()
  await expect(page.getByText('No host has agreed yet.')).toHaveCount(0)
})

test('a staff member without two-factor sees the gate', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: me({ is_day_staff: true, two_factor_enabled: false }) }))
  await page.route('**/api/v1/day/announcements**', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/v1/day/promo-codes**', (route) => route.fulfill({ status: 403, json: { detail: { code: 'two_factor_required' } } }))
  await page.goto('/admin/promo-codes')
  await expect(page.getByRole('heading', { name: 'Turn on sign-in with a Telegram code' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add promo code' })).toHaveCount(0)
})

test('a host has no «Day promo codes» in the menu and is sent away from the address', async ({ page }) => {
  await asStaff(page, { staff: false })
  await page.goto('/admin/promo-codes')
  await expect(page).toHaveURL(/\/bookings\/today$/)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Day promo codes' })).toHaveCount(0)
})

test('on a phone the list and the code do not scroll sideways', async ({ page }) => {
  await asStaff(page)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ['/admin/promo-codes', '/admin/promo-codes/p-zima']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false)
  }
})
