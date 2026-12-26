/**
 * What a guest has picked, typed or held stays theirs from page to page: through a reload, the way back, a slip
 * that closes a window, a look into Kaspi, a door with no network. The server's answers are made up.
 */

import { test, expect, type Page } from '@playwright/test'
import { dayFrom, GUEST_CODE, panelAnswer, stayAnswer, stubGuestPages } from '../fixtures/guest-pages'

// The made-up nights start on Almaty's today: the phone's day is the same one, whatever the hour of the run.
test.use({ viewport: { width: 390, height: 800 }, timezoneId: 'Asia/Almaty' })

const FLAT = '/altyn/ab12cd3'
const DATES = `in=${dayFrom(3)}&out=${dayFrom(6)}`
const bar = (page: Page) => page.getByTestId('bar-total')
// The step of the history a window stood for is gone (window-back.ts): a script is faster than that, a finger is not.
const settled = (page: Page) => page.waitForFunction(() => !window.history.state?.guestWindow)
const opened = (page: Page) => page.waitForFunction(() => window.history.state?.guestWindow === true)

async function book(page: Page) {
  await page.getByRole('button', { name: 'Забронировать' }).click()
  const sheet = page.getByRole('dialog', { name: 'Бронь' })
  await expect(sheet).toBeVisible()
  return sheet
}

test('the picked dates stand in the address: a reload and a shared link open the same stay', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: (data: { url: string }) => Promise.resolve(void (document.title = data.url)) })
  })
  await stubGuestPages(page)
  await page.goto(`${FLAT}?qr=made-up-secret`)
  await page.getByRole('button', { name: 'На 2 ночи' }).click()
  await expect(page).toHaveURL(/[?&]in=\d{4}-\d\d-\d\d&out=\d{4}-\d\d-\d\d/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'На 2 ночи' })).toHaveAttribute('aria-pressed', 'true')
  // The friend gets the flat with the dates, never the sticker's secret.
  await page.getByRole('button', { name: 'Поделиться' }).click()
  await expect(page).toHaveTitle(/\/altyn\/ab12cd3\?in=\d{4}-\d\d-\d\d&out=\d{4}-\d\d-\d\d$/)
  await page.getByRole('button', { name: 'Сбросить даты' }).click()
  await expect(page).not.toHaveURL(/in=/)
})

test('one price all the way: the bar, the calendar, the dates\' window and the booking say the booking\'s own', async ({ page }) => {
  await stubGuestPages(page)
  await page.route('**/api/v1/public/stays/*/quote**', (route) => route.fulfill({ json: { nights: 3, total: 3900000, extra_guests: 150000, discount: 0 } }))
  await page.goto(`${FLAT}?${DATES}&guests=5`)
  await expect(bar(page)).toHaveText('3 900 000 ₸')
  await expect(page.getByTestId('stay-total')).toHaveText('3 900 000 ₸')
  const sheet = await book(page)
  await expect(sheet.getByTestId('sheet-total')).toHaveText('3 900 000 ₸')
  // The sums stand by the step, with no scroll.
  await expect(sheet.getByTestId('sheet-total')).toBeInViewport({ ratio: 1 })
  await sheet.getByRole('button', { name: 'Изменить даты' }).click()
  await expect(page.getByTestId('dates-total')).toHaveText('3 900 000 ₸')
})

test('a slip that closes the booking window, or a reload, keeps what the guest typed', async ({ page }) => {
  await stubGuestPages(page)
  await page.goto(`${FLAT}?${DATES}`)
  let sheet = await book(page)
  await sheet.getByLabel('Имя').fill('Айгерим')
  const phone = sheet.getByLabel(/Номер Kaspi/)
  // Not told wrong while it is being typed; told once it is left short.
  await phone.pressSequentially('701 55')
  await expect(phone).toHaveAttribute('aria-invalid', 'false')
  await sheet.getByLabel('Имя').focus()
  await expect(phone).toHaveAttribute('aria-invalid', 'true')
  await phone.fill('+7 701 555 01 42')
  await sheet.getByRole('button', { name: 'Больше гостей' }).click()
  await sheet.getByRole('checkbox').first().check()
  await page.mouse.click(195, 10)
  await expect(sheet).toHaveCount(0)
  await settled(page)
  await page.reload()
  sheet = await book(page)
  await expect(sheet.getByLabel('Имя')).toHaveValue('Айгерим')
  await expect(sheet.getByLabel(/Номер Kaspi/)).toHaveValue('+7 701 555 01 42')
  await expect(sheet.getByRole('checkbox').first()).toBeChecked()
  // The house rules and the way for a guest with no Kaspi are in the form.
  await expect(sheet.getByText('Правила дома')).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Нет Kaspi? Напишите нам' })).toHaveAttribute('href', /wa\.me\/77001234567/)
})

test('a hold outlives a reload until its time, tells what was booked, and leads back to the flat', async ({ page }) => {
  await stubGuestPages(page)
  await page.route('**/api/v1/public/stays/*/book**', (route) =>
    route.fulfill({
      json: { guest_code: null, flat: 'ab12cd3', status: 'pending', expires_at: new Date(Date.now() + 1_800_000).toISOString(), deposit: 100000, phone: '+7 (701) *** ** 42', guests: 2, total: 3750000 },
    }),
  )
  await page.goto(`${FLAT}?${DATES}`)
  const sheet = await book(page)
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel(/Номер Kaspi/).fill('+7 701 555 01 42')
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  const heading = page.getByRole('heading', { name: /Даты за вами до/ })
  await expect(heading).toBeVisible()
  await settled(page)
  await page.reload()
  await expect(heading).toBeVisible()
  await expect(page.getByTestId('held-stay')).toContainText('Четырёхкомнатная с панорамными окнами')
  await expect(page.getByTestId('held-stay')).toContainText('3 ночи')
  await expect(page.getByRole('link', { name: 'Счёт не пришёл? Напишите нам' })).toBeVisible()
  await page.getByTestId('held-stay').getByRole('button', { name: 'Подробнее' }).click()
  await expect(bar(page)).toBeVisible()
  // The hold stays a tap away over the flat.
  await page.getByRole('button', { name: /^Даты за вами до/ }).click()
  await expect(heading).toBeVisible()
  // Its time is over: the flat's page as usual.
  await page.evaluate(() => {
    const key = 'stay-held:ab12cd3'
    const held = JSON.parse(localStorage.getItem(key)!)
    held.booking.expires_at = new Date(Date.now() - 1000).toISOString()
    localStorage.setItem(key, JSON.stringify(held))
  })
  await page.reload()
  await expect(bar(page)).toBeVisible()
  await expect(heading).toHaveCount(0)
})

test('dates taken meanwhile: the calendar reads anew, and the ways out stand by the words', async ({ page }) => {
  await stubGuestPages(page)
  let read = 0
  await page.route(/\/public\/stays\/ab12cd3\?/, (route) => {
    read += 1
    return route.fulfill({ json: stayAnswer() })
  })
  await page.route('**/api/v1/public/stays/*/book**', (route) => route.fulfill({ status: 409, json: { detail: 'taken' } }))
  await page.goto(`${FLAT}?${DATES}`)
  const sheet = await book(page)
  await sheet.getByLabel('Имя').fill('Айгерим')
  await sheet.getByLabel(/Номер Kaspi/).fill('+7 701 555 01 42')
  expect(read).toBe(1)
  await sheet.getByRole('button', { name: 'Забронировать' }).click()
  const why = sheet.getByRole('alert')
  await expect(why).toContainText('Не получилось удержать эти даты')
  await expect.poll(() => read).toBe(2)
  await expect(why.getByRole('link', { name: 'Спросить в WhatsApp' })).toBeVisible()
  await why.getByRole('button', { name: 'Изменить даты' }).click()
  await expect(page.getByRole('dialog', { name: 'Выбрать даты' })).toBeVisible()
})

test('back from a flat is to the list the guest came from, with its dates', async ({ page }) => {
  await stubGuestPages(page)
  const back = page.getByRole('link', { name: 'Все квартиры' })
  // Day's catalogue: its own address, city and dates.
  await page.goto(`/?${DATES}&guests=3`)
  await page.locator('a[href*="from=catalog"]').first().click()
  await expect(back).toHaveAttribute('href', `/?${DATES}&guests=3`)
  // The company's site keeps the search in its address, and the flat leads back to it.
  await page.goto(`/altyn?${DATES}&guests=3`)
  await expect(page.getByRole('heading', { name: /^Свободны / })).toBeVisible()
  await page.goto(`${FLAT}?${DATES}&guests=3`)
  await expect(back).toHaveAttribute('href', `/altyn?${DATES}&guests=3`)
  // A personal link: «Подробнее» opens its nights, and the way back is to the link.
  await page.goto('/o/offercode')
  await page.getByRole('link', { name: /^Подробнее/ }).first().click()
  await expect(page).toHaveURL(new RegExp(`in=${dayFrom(3)}&out=${dayFrom(17)}`))
  await expect(back).toHaveAttribute('href', '/o/offercode')
})

test('a personal link\'s form says what is left out, and what more guests cost', async ({ page }) => {
  await stubGuestPages(page)
  await page.route('**/api/v1/public/stays/*/quote**', (route) => route.fulfill({ json: { nights: 14, total: 17000000, extra_guests: 0, discount: 0 } }))
  await page.goto('/o/offercode')
  await page.getByRole('button', { name: /^Выбрать/ }).first().click()
  await expect(page.getByTestId('offer-total')).toHaveText('17 500 000 ₸')
  await page.getByRole('button', { name: 'Меньше гостей' }).click()
  await expect(page.getByTestId('offer-total')).toHaveText('17 000 000 ₸')
  const submit = page.getByRole('button', { name: 'Забронировать' })
  // The button is filled, as every main button: the page's colour reaches the form.
  expect(await submit.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await submit.click()
  await expect(page.getByRole('alert')).toHaveText('Отметьте, что принимаете правила дома.')
  await expect(page.getByRole('checkbox', { name: 'Принимаю правила дома' })).toBeFocused()
})

test('a dead link leads on: the message is not under the language button, and the flats are a tap away', async ({ page }) => {
  await stubGuestPages(page)
  await page.route('**/api/v1/public/stays/**', (route) => route.fulfill({ status: 404, json: { detail: 'Not found' } }))
  await page.goto(FLAT)
  const text = page.getByText('Эта ссылка не ведёт на свободную квартиру.')
  await expect(text).toBeVisible()
  const language = (await page.getByRole('button', { name: /^Язык/ }).boundingBox())!
  expect((await text.boundingBox())!.y).toBeGreaterThanOrEqual(language.y + language.height)
  await expect(page.getByRole('link', { name: 'Найти квартиру' })).toHaveAttribute('href', '/')
})

test('at a door with no network the guest\'s page opens as this phone had it last', async ({ page }) => {
  await stubGuestPages(page, { panel: panelAnswer(0) })
  await page.goto(`/g/${GUEST_CODE}`)
  await expect(page.getByTestId('door-code')).toContainText('12345678')
  await page.route(`**/api/v1/public/guest/${GUEST_CODE}`, (route) => route.abort())
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: 'Нет связи. Показываем то, что сохранили в' })).toBeVisible()
  await expect(page.getByTestId('door-code')).toContainText('12345678')
  // The link is gone: nothing of the old answer is shown, now or later.
  await page.route(`**/api/v1/public/guest/${GUEST_CODE}`, (route) => route.fulfill({ status: 404, json: { detail: 'Not found' } }))
  await page.reload()
  await expect(page.getByText('Ссылка не найдена.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть в Telegram' })).toHaveAttribute('href', /t\.me\/day_guest_bot/)
  expect(await page.evaluate((code) => localStorage.getItem(`guest-panel:${code}`), GUEST_CODE)).toBeNull()
})

test('a closed booking leaves no door code on the phone', async ({ page }) => {
  await stubGuestPages(page, { panel: panelAnswer(0) })
  await page.goto(`/g/${GUEST_CODE}`)
  await expect(page.getByTestId('door-code')).toBeVisible()
  await page.route(`**/api/v1/public/guest/${GUEST_CODE}`, (route) => route.fulfill({ json: panelAnswer(-3, { closed: true, access: null, path: [] }) }))
  await page.reload()
  await expect(page.getByText('Бронь закрыта').first()).toBeVisible()
  expect(await page.evaluate((code) => localStorage.getItem(`guest-panel:${code}`), GUEST_CODE)).toBeNull()
})

test('an unpaid hold says first what is asked for and until when', async ({ page }) => {
  const held = panelAnswer(3, { address_open: false, access: null, path: [], orders: [], deposit: { amount: 100000, status: 'pending', held: 0 } })
  Object.assign(held.booking, { status: 'pending', paid: 0, remaining: 3750000, hold_until: `${dayFrom(0)}T23:40:00` })
  await stubGuestPages(page, { panel: held })
  await page.goto(`/g/${GUEST_CODE}`)
  await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText('Ждёт залога до 23:40')
  const pay = page.getByRole('region', { name: 'Оплата' })
  await expect(pay.getByTestId('guest-to-hold')).toHaveText('100 000 ₸')
  await expect(pay).toContainText('Оплатите залог в Kaspi до 23:40. Без оплаты даты освободятся сами.')
  const ask = decodeURIComponent((await pay.getByRole('link').getAttribute('href'))!).replaceAll('\u00a0', ' ')
  expect(ask).toContain('Хочу оплатить залог 100 000 ₸')
})

test('the phone\'s Back closes the window on top, not the page', async ({ page }) => {
  await stubGuestPages(page)
  await page.goto('/altyn')
  await expect(page.locator('a[href*="/altyn/ab12cd"]').first()).toBeVisible()
  await page.goto(FLAT)
  await expect(page.getByRole('button', { name: 'Поделиться' })).toBeVisible()
  const here = new URL(page.url()).pathname
  // A photo over all the photos: one Back each, and the flat's page stays.
  await page.getByRole('button', { name: '3 фото' }).click()
  // By the attribute: a window under another is hidden from a screen reader.
  const all = page.locator('[role="dialog"]')
  await expect(all).toHaveCount(1)
  await page.getByRole('dialog').getByRole('button', { name: /^Фото 2/ }).click()
  await expect(all).toHaveCount(2)
  await opened(page)
  await page.goBack()
  await expect(all).toHaveCount(1)
  await opened(page)
  await page.goBack()
  await expect(all).toHaveCount(0)
  expect(new URL(page.url()).pathname).toBe(here)

  // The dates' window gives way to the booking's, and the dates picked in it stay in the address.
  await page.getByRole('button', { name: 'Выбрать даты' }).last().click()
  const dates = page.getByRole('dialog', { name: 'Выбрать даты' })
  await dates.getByRole('button', { name: 'На 3 ночи' }).click()
  await dates.getByRole('button', { name: 'Продолжить' }).click()
  const sheet = page.getByRole('dialog', { name: 'Бронь' })
  await expect(sheet).toBeVisible()
  await opened(page)
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/[?&]in=\d{4}-\d\d-\d\d&out=/)

  // Closed by its own button, a window leaves nothing behind: the next Back is the page's.
  await page.getByRole('button', { name: 'Забронировать' }).click()
  await sheet.getByRole('button', { name: 'Закрыть' }).click()
  await expect(sheet).toHaveCount(0)
  await settled(page)
  await page.goBack()
  await expect(page).toHaveURL(/\/altyn$/)
})

test('Back from a personal link\'s form is to its flats', async ({ page }) => {
  await stubGuestPages(page)
  await page.goto('/o/offercode')
  await page.getByRole('button', { name: /^Выбрать/ }).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Бронь')
  await opened(page)
  await page.goBack()
  await expect(page.getByRole('button', { name: /^Выбрать/ }).first()).toBeVisible()
  await expect(page).toHaveURL(/\/o\/offercode$/)
})

test('an order that opens WhatsApp still does, from a window that closes; the cart outlives a reload', async ({ page }) => {
  await stubGuestPages(page, { panel: panelAnswer(-1, { orders: [] }) })
  await page.route('https://wa.me/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>WhatsApp</p>' }))
  await page.route(`**/api/v1/public/guest/${GUEST_CODE}/orders`, (route) => route.fulfill({ json: { number: 7, total: 500, whatsapp_url: 'https://wa.me/77001234567?text=x' } }))
  await page.goto(`/g/${GUEST_CODE}`)
  await page.getByRole('button', { name: 'Добавить: Вода' }).click()
  await page.reload()
  await page.getByRole('button', { name: /^Корзина: 1/ }).click()
  await page.getByRole('button', { name: 'Отправить заказ' }).click()
  await page.waitForURL('https://wa.me/**')
})
