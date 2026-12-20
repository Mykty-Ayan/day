/**
 * Day's catalogue opened with a Day promo code in the address (?promo=ZIMA): it names the code,
 * lists the flats where it works and offers all flats. A Day code cannot be made through the app,
 * so the catalogue's answers are made here; the server's side is tested in the backend.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '@playwright/test'

test.use({ locale: 'ru-RU' })

const flat = (code: string, name: string, price: number) => ({
  code, name, complex_name: null, rooms: 1, max_guests: 2, area_total: 30, photo: null, night_price: price,
  free_from: '2026-12-20', photos: 0, stay_free: null, stay_total: null, city: 'Алматы', company: { slug: 'munar', title: 'Munar' },
})
const PARTICIPANT = flat('P1', 'Студия участника', 20000)
const OTHER = flat('P2', 'Двушка без кода', 28000)
const PERCENT = { code: 'ZIMA', discount_percent: '10', discount_fixed: null }

/** Answers the catalogue: the participants' flats and `promo` for the code, the whole catalogue for any other text.
 *  Returns the addresses asked. */
async function mockCatalog(page: Page, promo: typeof PERCENT | { code: string; discount_percent: null; discount_fixed: string } = PERCENT) {
  const asked: URL[] = []
  await page.route('**/api/v1/public/catalog*', async (route) => {
    const url = new URL(route.request().url())
    asked.push(url)
    const typed = url.searchParams.get('promo')
    const day = typed?.toLowerCase() === promo.code.toLowerCase()
    const none = url.searchParams.has('check_in') && day
    await route.fulfill({
      json: {
        cities: [{ name: 'Алматы', flats: day ? 1 : 2 }],
        flats: none ? [] : day ? [PARTICIPANT] : [PARTICIPANT, OTHER],
        promo: day ? promo : null,
        today: '2026-12-20',
      },
    })
  })
  return asked
}

test('with a Day code the catalogue names it, lists the participants, and «show all» keeps the code in the links', async ({ page }) => {
  const asked = await mockCatalog(page)
  await page.goto('/?promo=zima')
  // The heading is written from the code as stored, not as typed.
  await expect(page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })).toBeVisible()
  await expect(page.getByText('Скидка 10 % на ночи. Цену со скидкой покажем на странице квартиры.')).toBeVisible()
  const studio = page.getByRole('link', { name: /Студия участника/ })
  await expect(studio).toHaveAttribute('href', /promo=zima/)
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveCount(0)
  expect(asked.at(-1)!.searchParams.get('promo')).toBe('zima')

  await page.getByRole('button', { name: 'Показать все квартиры' }).click()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveAttribute('href', /promo=zima/)
  await expect(studio).toHaveAttribute('href', /promo=zima/)
  expect(asked.at(-1)!.searchParams.has('promo')).toBe(false)
  await expect(page.getByRole('heading', { level: 2, name: 'Промокод ZIMA действует не во всех квартирах' })).toBeVisible()
  // The address keeps the code.
  expect(new URL(page.url()).searchParams.get('promo')).toBe('zima')

  await page.getByRole('button', { name: 'Показать квартиры с промокодом' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveCount(0)
})

test('Back after «show all» returns to the flats with the code, Forward shows the whole catalogue, the address keeps the code', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/?promo=ZIMA')
  const codeCard = page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })
  await expect(codeCard).toBeVisible()
  await page.getByRole('button', { name: 'Показать все квартиры' }).click()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toBeVisible()
  // One step in the history, and the address is the same: a copied link carries no «all» view.
  expect(new URL(page.url()).searchParams.get('promo')).toBe('ZIMA')

  await page.goBack()
  await expect(codeCard).toBeVisible()
  await expect(page.getByRole('link', { name: /Студия участника/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.get('promo')).toBe('ZIMA')

  await page.goForward()
  await expect(page.getByRole('heading', { level: 2, name: 'Промокод ZIMA действует не во всех квартирах' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toBeVisible()
})

test('the card\'s own button does not grow the history: Back leaves the catalogue for the page before it', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/host')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goto('/?promo=ZIMA')
  await page.getByRole('button', { name: 'Показать все квартиры' }).click()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toBeVisible()
  await page.getByRole('button', { name: 'Показать квартиры с промокодом' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveCount(0)

  await page.goBack()
  await expect(page).toHaveURL(/\/host$/)
})

test('a discount in a sum is written as money off the nights', async ({ page }) => {
  await mockCatalog(page, { code: 'MINUS5', discount_percent: null, discount_fixed: '5000.00' })
  await page.goto('/?promo=MINUS5')
  await expect(page.getByText('Скидка 5 000 ₸ от цены за ночи. Цену со скидкой покажем на странице квартиры.')).toBeVisible()
})

test('any other text in the address shows no card, and the typed code still goes to the flats', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/?promo=T8N4RW6')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно')
  await expect(page.getByRole('link', { name: /Двушка без кода/ })).toHaveAttribute('href', /promo=T8N4RW6/)
  await expect(page.getByRole('link', { name: /Студия участника/ })).toHaveAttribute('href', /promo=T8N4RW6/)
  await expect(page.getByRole('button', { name: 'Показать все квартиры' })).toHaveCount(0)
  await expect(page.getByText(/действует промокод/)).toHaveCount(0)
})

test('a city page takes the code too, and a search that finds nothing keeps the card and the way out', async ({ page }) => {
  const asked = await mockCatalog(page)
  await page.goto('/almaty?promo=ZIMA')
  await expect(page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Студия участника/ })).toBeVisible()
  expect(asked.at(-1)!.searchParams.get('promo')).toBe('ZIMA')
  expect(asked.at(-1)!.searchParams.get('city')).toBe('Алматы')

  // Dates with no flat free: the page's own empty state, the card stays, and «show all» leaves the filter.
  await page.goto('/?promo=ZIMA&in=2027-01-10&out=2027-01-12&guests=2')
  await expect(page.getByText('На эти даты свободных квартир нет.')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Квартиры, где действует промокод ZIMA' })).toBeVisible()
  await page.getByRole('button', { name: 'Показать все квартиры' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Промокод ZIMA действует не во всех квартирах' })).toBeVisible()
})

test('a code of 32 characters wraps inside the card on a phone', async ({ page }) => {
  const long = 'ZIMA2026ZIMA2026ZIMA2026ZIMA2026'
  await mockCatalog(page, { code: long, discount_percent: '10', discount_fixed: null })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/?promo=${long}`)
  await expect(page.getByRole('heading', { level: 2, name: `Квартиры, где действует промокод ${long}` })).toBeVisible()
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits).toBe(true)
})
