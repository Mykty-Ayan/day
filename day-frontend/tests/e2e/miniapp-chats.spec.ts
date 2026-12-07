/**
 * "Who wrote on WhatsApp" as the mockup draws it: the people the CRM reported
 * are picked on the new booking's guest step and in "Whom to send to" instead
 * of typing the phone; "Another number" brings the field back.
 */

import type { APIRequestContext } from '@playwright/test'
import { test, expect } from '../fixtures/e2e-auth'
import { openMiniApp } from '../fixtures/miniapp'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const PRICING = { base_price: 10000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 }

/** A flat to sell tonight, with a price. */
async function freeFlat(request: APIRequestContext) {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, { data: PRICING })
  return flat
}

/** What the CRM reports: the guest's last message, minutes ago. */
async function wrote(request: APIRequestContext, phone: string, name: string | null, text: string, minutesAgo: number) {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  const put = await request.put(`${API_BASE}/recent-chats/${encodeURIComponent(phone)}`, {
    data: { name, last_message: text, last_message_at: at, source: 'whatsapp' },
  })
  expect(put.status(), await put.text()).toBe(204)
}

test('the guest step: a chat fills the guest, a known one shows their bookings, another number is typed', async ({
  page,
  request,
  authTokens,
}) => {
  const flat = await freeFlat(request)
  try {
    const stayed = await request.post(`${API_BASE}/bookings`, {
      data: createTestBooking(flat.id, {
        guest_name: 'Мадина Т.', guest_phone: '+77771234567', check_in: futureDate(20), check_out: futureDate(21),
      }),
    })
    expect(stayed.ok(), await stayed.text()).toBeTruthy()
    await wrote(request, '+77771234567', 'Мадина Т.', 'Спасибо, буду в 15:00', 24 * 60)
    await wrote(request, '87476150892', null, 'Сколько стоит двушка на 2 ночи?', 30)
    await wrote(request, '+77004021833', 'Алия', 'Здравствуйте, на выходные свободно?', 10)

    await openMiniApp(page, authTokens)
    await page.getByRole('button', { name: 'New booking', exact: true }).click()
    await page.getByRole('button', { name: 'Show free' }).click()
    await page.getByRole('button', { name: new RegExp(flat.internal_name) }).click()
    await expect(page.getByText('Step 3 of 4 · guest')).toBeVisible()

    // The freshest first; no phone field while a chat can be picked.
    await expect(page.getByText('Who wrote on WhatsApp')).toBeVisible()
    const rows = page.getByRole('button', { pressed: false }).filter({ hasText: '“' })
    await expect(rows.nth(0)).toContainText('Алия')
    await expect(rows.nth(1)).toContainText('+7 747 615 08 92')
    await expect(rows.nth(1)).toContainText('no name in WhatsApp')
    await expect(rows.nth(2)).toContainText('Мадина Т.')
    await expect(rows.nth(2)).toContainText('1 booking')
    await expect(rows.nth(2)).toContainText('yesterday')
    await expect(page.getByLabel("Guest's phone")).toHaveCount(0)
    const next = page.getByRole('button', { name: 'Next' })
    await expect(next).toBeDisabled()

    // A chat with a name: the name is filled in, to change if need be.
    const alia = page.getByRole('button', { name: /Алия/ })
    await alia.click()
    await expect(alia).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Guest name')).toHaveValue('Алия')
    await expect(next).toBeEnabled()

    // A guest who stayed: the booking goes under the name on file.
    await page.getByRole('button', { name: /Мадина Т\./ }).click()
    await expect(page.getByText('A known guest: Мадина Т., 1 booking. The booking goes under this name.')).toBeVisible()
    await expect(page.getByLabel('Guest name')).toHaveCount(0)

    // Another number: the phone and the name are typed.
    await page.getByRole('button', { name: 'Another number' }).click()
    await expect(page.getByLabel("Guest's phone")).toHaveValue('')
    await expect(page.getByRole('button', { name: 'Another number' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { pressed: true }).filter({ hasText: '“' })).toHaveCount(0)
    await expect(next).toBeDisabled()
    await page.getByLabel("Guest's phone").fill('+7 701 555 00 00')
    await page.getByLabel('Guest name').fill('Ерлан')
    await next.click()
    await expect(page.getByText('Guest', { exact: true }).locator('..')).toContainText('Ерлан, +7 701 555 00 00')

    // Back on the guest step the typed number keeps its field.
    await page.getByRole('button', { name: 'Change the guest' }).click()
    await expect(page.getByLabel("Guest's phone")).toHaveValue('+7 701 555 00 00')
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})

test('whom to send to: a named chat is picked at once, a nameless one asks the name', async ({
  page,
  request,
  authTokens,
}) => {
  const flat = await freeFlat(request)
  try {
    await wrote(request, '+77476150892', null, 'Сколько стоит двушка на 2 ночи?', 30)
    await wrote(request, '+77004021833', 'Алия', 'Здравствуйте, на выходные свободно?', 10)

    await openMiniApp(page, authTokens, '/tma')
    await page.getByRole('button', { name: 'Send options' }).click()
    const offer = page.getByRole('dialog', { name: 'Send options' })
    await offer.locator('footer').getByRole('button', { name: 'Choose whom to send to' }).click()

    const to = page.getByRole('dialog', { name: 'Whom to send to' })
    await expect(to.getByText('Who wrote on WhatsApp')).toBeVisible()
    await expect(to.locator('footer')).toHaveCount(0)
    await to.getByRole('button', { name: /Алия/ }).click()
    const row = offer.getByRole('button', { name: 'Change whom to send to' })
    await expect(row).toContainText('Алия')
    await expect(row).toContainText('“Здравствуйте, на выходные свободно?”')

    await row.click()
    await to.getByRole('button', { name: /\+7 747 615 08 92/ }).click()
    const done = to.locator('footer').getByRole('button', { name: 'Done' })
    await expect(done).toBeDisabled()
    await to.getByLabel('Guest name').fill('Ерлан')
    await done.click()
    await expect(row).toContainText('Ерлан')
    await expect(row).toContainText('“Сколько стоит двушка на 2 ночи?”')

    await offer.locator('footer').getByRole('button', { name: 'Create link' }).click()
    await expect(page.getByRole('dialog', { name: 'Link for the guest is ready' })).toContainText('Ерлан, +7 747 615 08 92')
  } finally {
    await request.delete(`${API_BASE}/properties/${flat.id}`)
  }
})
