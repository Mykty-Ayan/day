/**
 * The check-in photos on a guest's own page open on the whole screen (the owner, 19 Dec), not in a
 * browser tab of their own: the group of the photo tapped turns sideways, its caption is under it,
 * a swipe down or the button closes it. A video stays a link to the phone's own player.
 * Real touches through the browser's own input, as in guest-photo-swipe.
 */

import type { Page } from '@playwright/test'
import { test, expect } from '@playwright/test'

const CODE = 'abcdefghjkmnpqrs'
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
test.skip(({ browserName }) => browserName !== 'chromium', 'the touches go through the Chrome DevTools protocol, which WebKit has not')

function today(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Almaty' })
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const PHOTOS = [
  { url: 'https://example.com/yard.jpg?sig=1', caption: 'Калитка во двор, код 1590' },
  { url: 'https://example.com/door.jpg?sig=1', caption: 'Дверь и замок' },
  { url: 'https://example.com/lock.mp4?sig=1', caption: 'Как открыть замок', kind: 'video' },
]

async function open(page: Page) {
  const now = today()
  const body = {
    closed: false,
    today: now,
    company: { slug: 'munar', title: 'Munar', logo_url: null, accent_color: null, whatsapp: '77001234567' },
    guest_name: 'Жалгас',
    booking: { status: 'confirmed', rental_mode: 'daily', check_in: `${now}T14:00:00`, check_out: `${addDays(now, 2)}T12:00:00`, adults: 1, total: 40000, paid: 40000, remaining: 0 },
    flat: { name: 'Т13 у Байтерека', address: 'Астана, Кабанбай батыра 11', latitude: 51.12, longitude: 71.43, map_url: null, check_in_hour: 14, check_out_hour: 12, house_rules: 'Не курить', check_out_instructions: 'Ключи оставьте на столе' },
    access: { instructions: 'Код двери 4821', wifi_name: null, wifi_password: null, facts: [], photos: PHOTOS },
    lead_hours: 24,
  }
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  // The private files, as a picture each: the swipe is told from the picture it shows.
  await page.route('https://example.com/*.jpg*', (route) => {
    const colour = route.request().url().includes('yard') ? '#4a7c59' : '#7c5a4a'
    route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${colour}"/></svg>` })
  })
  await page.route(`**/api/v1/public/guest/${CODE}`, (route) => route.fulfill({ json: body }))
  await page.goto(`/g/${CODE}`)
}

/** One finger from `from` to `to` in `steps` moves, then up. */
async function drag(page: Page, from: [number, number], to: [number, number], steps = 8) {
  const cdp = await page.context().newCDPSession(page)
  const at = (k: number) => ({ x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps, id: 1 })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] })
  for (let k = 1; k <= steps; k += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(k)] })
    await page.waitForTimeout(16)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('a tap on a check-in photo opens it on the whole screen with its caption; the video is still a link', async ({ page }) => {
  await open(page)
  const path = page.getByRole('region', { name: 'Путь до двери' })
  // A video stays a link to the phone's own player.
  const video = path.getByRole('link', { name: 'Как открыть замок' })
  await expect(video).toHaveAttribute('target', '_blank')
  await expect(video).toHaveAttribute('href', 'https://example.com/lock.mp4?sig=1')
  await expect(path.getByRole('link')).toHaveCount(1)

  await path.getByRole('button', { name: 'Калитка во двор, код 1590' }).tap()
  const viewer = page.getByRole('dialog', { name: 'Фото' })
  await expect(viewer.getByText('1 / 2')).toBeVisible()
  await expect(viewer.getByTestId('photo-caption')).toHaveText('Калитка во двор, код 1590')
  await expect(viewer.getByRole('button', { name: 'Закрыть' })).toBeFocused()

  // A sideways swipe shows the next photo of the path, with its own caption; the video is not in the strip.
  await drag(page, [330, 400], [60, 400], 10)
  await expect(viewer.getByText('2 / 2')).toBeVisible()
  await expect(viewer.getByTestId('photo-caption')).toHaveText('Дверь и замок')

  await viewer.getByRole('button', { name: 'Закрыть' }).tap()
  await expect(viewer).toHaveCount(0)
})

test('Esc closes the photo and a drag down closes it too', async ({ page }) => {
  await open(page)
  const path = page.getByRole('region', { name: 'Путь до двери' })
  await path.getByRole('button', { name: 'Дверь и замок' }).tap()
  const viewer = page.getByRole('dialog', { name: 'Фото' })
  await expect(viewer.getByText('2 / 2')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)

  await path.getByRole('button', { name: 'Калитка во двор, код 1590' }).tap()
  await expect(viewer.getByText('1 / 2')).toBeVisible()
  await drag(page, [195, 300], [195, 560])
  await expect(viewer).toHaveCount(0)
})
