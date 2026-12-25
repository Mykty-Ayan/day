/** Day's articles for guests, /guide/<slug>: found from the first page, read in the guest's language. */

import { test, expect } from '@playwright/test'

test.use({ locale: 'ru-RU' })

test('an article is found on Day’s first page, leads to the flats and to the other one', async ({ page }) => {
  await page.goto('/')
  const tips = page.getByRole('region', { name: 'Советы гостям' })
  await expect(tips.getByRole('link')).toHaveCount(2)
  await tips.getByRole('link', { name: /не попасть на мошенников/ }).click()
  await expect(page).toHaveURL(/\/guide\/bez-moshennikov$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Как снять квартиру посуточно в Алматы и не попасть на мошенников')
  await expect(page).toHaveTitle(/мошенников · Day$/)
  await expect(page.getByRole('heading', { level: 2, name: 'Если деньги уже перевели' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Найти квартиру' })).toHaveAttribute('href', '/')
  await page.getByRole('region', { name: 'Советы гостям' }).getByRole('link', { name: /заселиться/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/ночью или поездом/)
})

test('an article speaks the guest’s language, and an unknown one says so', async ({ page }) => {
  // Set before the page, not on «/» first: the catalogue writes its address as it opens, and WebKit
  // then breaks off a move made at that moment.
  await page.addInitScript(() => localStorage.setItem('guest-language', 'en'))
  await page.goto('/guide/zaselitsya-nochyu')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/let yourself into a flat/)
  await page.goto('/guide/no-such')
  await expect(page.getByText('There is no such article')).toBeVisible()
})
