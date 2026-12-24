/**
 * The sticker in the flat (an NFC tag, a QR code): the owner copies its link in the cabinet, and only
 * that link offers the guest staying now their booking. The flat's code is in the open catalogue, so
 * the same words added by hand to the catalogue's link show nothing, the guest's number included.
 */

import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { createTestBooking, createTestProperty, flatPagePath, futureDate, API_BASE } from '../fixtures/test-data'

/** A flat on sale with a guest staying since yesterday till tomorrow: at any hour of the test. */
async function flatWithAGuest(request: APIRequestContext) {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: { ...createTestProperty(), max_guests: 2 } })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 20000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const made = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { guest_phone: '+77023771234', check_in: futureDate(-1), check_out: futureDate(1) }),
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  const booking = await made.json()
  const confirmed = await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { status: 'confirmed' } })
  expect(confirmed.ok(), await confirmed.text()).toBeTruthy()
  return { id: flat.id as string, path: await flatPagePath(request, flat.public_code), guestPath: `/g/${booking.guest_url.split('/').pop()}` }
}

/** The flat's page is open and the server has said who stays there. */
async function openAnswered(page: Page, address: string) {
  const answered = page.waitForResponse((r) => r.url().includes('/here?') && r.request().method() === 'GET')
  await page.goto(address)
  return (await answered).json()
}

test("the sticker's link opens the guest's booking, the catalogue's link with the word by hand does not", async ({ page, request }) => {
  const flat = await flatWithAGuest(request)
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  const { secret } = await (await request.get(`${API_BASE}/properties/${flat.id}/sticker-secret`)).json()
  const open = page.getByRole('button', { name: 'Открыть мою бронь' })

  // A made-up secret: the server answers as for an empty flat.
  expect(await openAnswered(page, `${flat.path}?nfc=s0000000000000000`)).toEqual({ staying: false, by_phone: false, mine: false, hints: [] })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(open).toHaveCount(0)

  await openAnswered(page, `${flat.path}?nfc=${secret}&utm_source=tag`)
  await expect(open).toBeVisible()
  // The secret has left the address, the rest is as it was; the page opened again still knows it.
  await expect(page).toHaveURL(new RegExp(`${flat.path}\\?utm_source=tag$`))
  await page.reload()
  await open.click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('+7 (702) 377 ****')

  // No Redis here, and without it the server lets no digits be tried: the answer is made up, the
  // request is not.
  let sent: unknown
  await page.route('**/public/stays/*/here', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { guest_code: flat.guestPath.split('/').pop() } })
  })
  await sheet.getByRole('textbox').fill('1234')
  await sheet.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${flat.guestPath}$`))
  expect(sent).toEqual({ digits: '1234', key: secret })
})

test('the owner copies the link for the sticker and changes it: the old one opens nothing', async ({ page, browser, request }) => {
  const flat = await flatWithAGuest(request)
  await page.goto(`/properties/${flat.id}?tab=about`)
  const card = page.getByRole('region', { name: 'Sticker link' })
  const link = card.getByRole('textbox', { name: 'Sticker link' })
  await expect(link).toHaveValue(/\?nfc=s[0-9a-f]{16}$/)
  const before = await link.inputValue()
  expect(new URL(before).pathname).toBe(flat.path)

  await card.getByRole('button', { name: 'Change link' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Change link' }).click()
  await expect(page.getByText('Link changed. Write the new one to the sticker')).toBeVisible()
  await expect(link).not.toHaveValue(before)
  const after = await link.inputValue()

  // A browser that never signed in.
  const guest = await browser.newContext({ locale: 'ru-RU', baseURL: test.info().project.use.baseURL })
  const tap = await guest.newPage()
  expect((await openAnswered(tap, flat.path + new URL(before).search)).staying).toBe(false)
  expect((await openAnswered(tap, flat.path + new URL(after).search)).staying).toBe(true)
  await expect(tap.getByRole('button', { name: 'Открыть мою бронь' })).toBeVisible()
  await guest.close()
})
