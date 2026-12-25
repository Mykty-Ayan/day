/**
 * The catalogue's page of a residential complex (/almaty/zhk-auezov-city): its flats, what Day tells of
 * the place, the way up to the city; and the first page's own words about Day. The catalogue's answers are
 * made here, the server's side is tested in the backend.
 */

import { test, expect } from '@playwright/test'

test.use({ locale: 'ru-RU' })

const FLAT = {
  code: 'P1', name: 'Студия у парка', complex_name: 'Auezov City', rooms: 1, max_guests: 2, area_total: 30, photo: null, night_price: 18000,
  free_from: '2026-12-20', photos: 0, stay_free: null, stay_total: null, city: 'Алматы', company: { slug: 'munar', title: 'Munar' },
}
const ABOUT = { ru: 'Жилой комплекс на проспекте Райымбека.', kk: 'Райымбек даңғылындағы кешен.', en: 'A complex on Raiymbek Avenue.' }

const NOTES: Record<string, object> = {
  '': { title: 'Как работает Day', items: [{ heading: 'Кто делает Day', text: ['Day — сервис Daiyn Solutions.'], link: { name: 'daiynsolutions.com', url: 'https://daiynsolutions.com/' } }] },
  Алматы: { title: 'Квартира посуточно в Алматы: что знать гостю', items: [{ heading: 'Квартира или гостиница', text: ['Своя кухня.', 'Завтрак.'], link: null }] },
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/public/catalog*', async (route) => {
    const asked = new URL(route.request().url()).searchParams
    const complex = asked.get('complex') === 'zhk-auezov-city' && asked.get('city') === 'Алматы'
    await route.fulfill({
      json: {
        cities: [{ name: 'Алматы', flats: 1 }],
        flats: [FLAT],
        today: '2026-12-20',
        complexes: complex ? [] : [{ city: 'almaty', slug: 'zhk-auezov-city', name: 'Auezov City', flats: 1 }],
        complex: complex
          ? { name: 'Auezov City', about: [ABOUT[asked.get('lang') as keyof typeof ABOUT]], nearby: [{ name: 'Вокзал Алматы-2', minutes: 10, by: 'car' }] }
          : null,
        notes: complex ? null : NOTES[asked.get('city') ?? ''],
      },
    })
  })
})

test('from Day’s first page to the complex, and up to its city', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Что такое Day' })).toContainText('Денег с гостя за бронь Day не берёт')
  await expect(page.getByRole('region', { name: 'Как работает Day' }).getByRole('link')).toHaveAttribute('href', 'https://daiynsolutions.com/')
  await page.getByRole('region', { name: 'Жилые комплексы' }).getByRole('link', { name: /Квартиры посуточно в Auezov City/ }).click()
  await expect(page).toHaveURL(/\/almaty\/zhk-auezov-city$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно в Auezov City')
  await expect(page).toHaveTitle('Квартиры посуточно в Auezov City · Day')
  await expect(page.getByRole('region', { name: 'О комплексе' })).toContainText(ABOUT.ru)
  await expect(page.getByRole('region', { name: 'Что рядом' })).toContainText('10 мин на машине')
  await expect(page.getByRole('link', { name: /Студия у парка/ })).toHaveAttribute('href', /^\/munar\/P1\?from=catalog$/)
  await page.getByRole('navigation', { name: 'Город' }).getByRole('link', { name: 'Алматы' }).click()
  await expect(page).toHaveURL(/\/almaty$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Квартиры посуточно в\u00a0Алматы')
  await expect(page.getByRole('region', { name: 'Квартира посуточно в Алматы: что знать гостю' })).toContainText('Завтрак.')
})

test('the complex is told in the guest’s language, in English when Day has no words in it', async ({ page }) => {
  await page.goto('/almaty/zhk-auezov-city')
  await expect(page.getByText(ABOUT.ru)).toBeVisible()
  await page.evaluate(() => localStorage.setItem('guest-language', 'kz'))
  await page.reload()
  await expect(page.getByText(ABOUT.kk)).toBeVisible()
  await page.evaluate(() => localStorage.setItem('guest-language', 'de'))
  await page.reload()
  await expect(page.getByText(ABOUT.en)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wohnungen pro Nacht in Auezov City')
})

test('an address in English opens the page in English, at the page’s own address', async ({ page }) => {
  await page.goto('/en/almaty/zhk-auezov-city?guests=3')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Flats by the night in Auezov City')
  await expect(page.getByText(ABOUT.en)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/almaty/zhk-auezov-city')
  await page.getByRole('navigation', { name: 'City' }).getByRole('link', { name: 'Almaty' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Flats by the night in Almaty')
  await page.goto('/kk')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Тәуліктік пәтерлер')
  expect(new URL(page.url()).pathname).toBe('/')
})
