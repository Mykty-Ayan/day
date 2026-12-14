/**
 * "Send options" in the Mini App as the mockup draws it: whom to send to, the
 * nights, the free flats ticked and the taken ones greyed, then a personal link
 * (`/o/<code>`) the operator copies into the guest's chat. Day sends nothing.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

test('a link for the guest: the number and name, the free flat, then copied', async ({ page, request, authTokens, browserName }) => {
  // WebKit knows no 'clipboard-write' permission and throws on it; writing after a tap needs none there.
  if (browserName !== 'webkit') await page.context().grantPermissions(['clipboard-write'])
  // What this page wrote, kept in the page: WebKit's clipboard is the machine's, shared by parallel workers.
  await page.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = (text: string) => {
      ;(window as unknown as { copied?: string }).copied = text
      return write(text)
    }
  })
  const free = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  const taken = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  for (const flat of [free, taken]) {
    await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
    await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  }
  try {
    const made = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(taken.id, { guest_name: 'Занял', check_in: futureDate(0), check_out: futureDate(1) }),
    })
    expect(made.ok(), await made.text()).toBeTruthy()
    await request.post(`${API_BASE}/bookings/${(await made.json()).id}/status`, { data: { target_status: 'confirmed' } })

    await openMiniApp(page, authTokens, '/tma')
    await page.getByRole('button', { name: 'Send options' }).click()
    const offer = page.getByRole('dialog', { name: 'Send options' })
    const main = offer.locator('footer').getByRole('button')
    await expect(main).toHaveText('Choose whom to send to')

    // Tonight: this flat is ticked with its price, the other one is taken.
    const ours = offer.getByRole('checkbox', { name: new RegExp(free.internal_name) })
    await expect(ours).toHaveAttribute('aria-checked', 'true')
    await expect(ours).toContainText('10,000 ₸')
    await expect(offer.locator('div').filter({ hasText: taken.internal_name }).filter({ hasText: 'taken' }).last()).toBeVisible()
    // Only ours goes out: the company's other free flats are unticked.
    for (const box of await offer.getByRole('checkbox', { checked: true }).all()) {
      if (!(await box.textContent())?.includes(free.internal_name)) await box.click()
    }

    await main.click()
    const to = page.getByRole('dialog', { name: 'Whom to send to' })
    const done = to.locator('footer').getByRole('button', { name: 'Done' })
    await to.getByLabel('Guest phone').fill('8 701 555 12 34')
    await expect(done).toBeDisabled()
    await to.getByLabel('Guest name').fill('Алия')
    await done.click()
    await expect(offer.getByRole('button', { name: 'Change whom to send to' })).toContainText('Алия')
    await expect(offer.getByRole('button', { name: 'Change whom to send to' })).toContainText('+7 701 555 12 34')

    await expect(main).toHaveText('Create link')
    await main.click()
    const ready = page.getByRole('dialog', { name: 'Link for the guest is ready' })
    await expect(ready).toContainText('Алия, +7 701 555 12 34')
    await expect(ready).toContainText('1 night, 1 property. Works until the check-in day.')
    const code = (await ready.textContent())!.match(/\/o\/([A-Za-z0-9]+)/)![1]
    const page_ = await (await request.get(`${API_BASE}/public/offers/${code}`)).json()
    expect(page_.flats.map((flat: { name: string }) => flat.name)).toEqual([free.name])
    expect(page_.check_in).toBe(futureDate(0))

    await ready.getByRole('button', { name: 'Copy link' }).click()
    const copied = page.getByRole('dialog', { name: 'Link copied' })
    await expect(copied).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { copied?: string }).copied)).toContain(`/o/${code}`)
    await copied.getByRole('button', { name: 'Go home' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    for (const flat of [free, taken]) await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
