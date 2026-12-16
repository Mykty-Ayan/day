/**
 * Promo codes: the owner adds one in a panel, sees it in the list with its discount and conditions,
 * is told when a code is taken (a switched-off one too), changes it and switches it off and on.
 */

import { test, expect } from '../fixtures/e2e-auth'
import { API_BASE } from '../fixtures/test-data'

test('a promo code is added, refused as taken, changed, switched off and on again', async ({ page, request }) => {
  await page.goto('/promo-codes')
  await expect(page.getByRole('heading', { name: 'Promo codes' })).toBeVisible()
  await expect(page.getByText('No promo codes yet')).toBeVisible()

  await page.getByRole('button', { name: 'Add promo code' }).click()
  const panel = page.getByRole('dialog', { name: 'New promo code' })
  // Wrong fields are named at once, each at its own place; nothing is sent.
  await panel.locator('#promo-code').fill('a b')
  await panel.locator('#promo-value').fill('70')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.locator('#promo-code')).toHaveAttribute('aria-invalid', 'true')
  await expect(panel.getByRole('alert').filter({ hasText: '3 to 32 characters' })).toBeVisible()
  await expect(panel.getByRole('alert').filter({ hasText: 'percent above 0' })).toBeVisible()
  expect(await (await request.get(`${API_BASE}/promo-codes`)).json()).toEqual([])

  // 70 % does not become a sum of 70: the other kind of discount starts empty.
  await panel.getByRole('radio', { name: 'Sum' }).click()
  await expect(panel.locator('#promo-value')).toHaveValue('')
  await panel.getByRole('radio', { name: 'Percent' }).click()

  await panel.locator('#promo-code').fill('leto')
  await panel.locator('#promo-value').fill('10')
  await panel.locator('#promo-once').click()
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel).toHaveCount(0)
  const row = page.getByRole('button', { name: /LETO/ })
  await expect(row).toContainText('−10 %')
  await expect(row).toContainText('One booking per guest')

  // The same code again: said at the code field, and what was typed stays.
  await page.getByRole('button', { name: 'Add promo code' }).click()
  const again = page.getByRole('dialog', { name: 'New promo code' })
  await again.locator('#promo-code').fill('LETO')
  await again.locator('#promo-value').fill('15')
  await again.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(again.getByRole('alert')).toContainText('already exists')
  await expect(again.locator('#promo-code')).toHaveAttribute('aria-invalid', 'true')
  await expect(again.locator('#promo-value')).toHaveValue('15')
  await again.getByRole('button', { name: 'Close' }).click()

  // A sum code, changed from a sum to a percent: the sum is cleared.
  await request.post(`${API_BASE}/promo-codes`, { data: { code: 'SEZON', discount_fixed: '5000', min_nights: 3 } })
  await page.reload()
  const sum = page.getByRole('button', { name: /SEZON/ })
  await expect(sum).toContainText('−5,000')
  await expect(sum).toContainText('From 3 nights')
  await sum.click()
  const details = page.getByRole('dialog', { name: 'SEZON' })
  await expect(details.locator('#promo-code')).toHaveAttribute('readonly', '')
  await details.getByRole('radio', { name: 'Percent' }).click()
  await details.locator('#promo-value').fill('20')
  await details.getByRole('button', { name: 'Save' }).click()
  await expect(details).toHaveCount(0)
  await expect(sum).toContainText('−20 %')

  // Switched off, a code moves to its own section and its name stays taken.
  await row.click()
  await page.getByRole('dialog', { name: 'LETO' }).getByRole('button', { name: 'Switch off' }).click()
  const off = page.getByRole('region', { name: 'Switched off' })
  await expect(off.getByRole('button', { name: /LETO/ })).toBeVisible()
  await page.getByRole('button', { name: 'Add promo code' }).click()
  const taken = page.getByRole('dialog', { name: 'New promo code' })
  await taken.locator('#promo-code').fill('leto')
  await taken.locator('#promo-value').fill('5')
  await taken.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(taken.getByRole('alert')).toContainText('switch it on again')
  await taken.getByRole('button', { name: 'Close' }).click()

  await off.getByRole('button', { name: /LETO/ }).click()
  await page.getByRole('dialog', { name: 'LETO' }).getByRole('button', { name: 'Switch on' }).click()
  await expect(page.getByRole('region', { name: 'Switched off' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /LETO/ })).toBeVisible()
})

test('a code whose last day to book has passed is marked as expired', async ({ page, request }) => {
  const made = await request.post(`${API_BASE}/promo-codes`, {
    data: { code: 'OLDSPRING', discount_percent: '15', book_until: '2020-04-30' },
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  await page.goto('/promo-codes')
  const row = page.getByRole('button', { name: /OLDSPRING/ })
  await expect(row).toContainText('Expired')
  await expect(row).toContainText('Book by Apr 30, 2020')
})
