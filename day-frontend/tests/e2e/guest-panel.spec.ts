/**
 * A guest opens their own page by its link, with no sign-in: the stay, the
 * address, the debt and a WhatsApp button to pay; after payment, how to get in.
 * The server decides what the page gets; here its answer is fixed, so the page's
 * part is checked on its own (the server's part: tests/test_guest_panel.py).
 */

import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { test as withCompany } from '../fixtures/e2e-auth'
import { API_BASE, createTestBooking, createTestProperty, futureDate } from '../fixtures/test-data'

const CODE = 'abcdefghjkmnpqrs'

function today(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Almaty' })
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function answer(over: Record<string, unknown> = {}, booking: Record<string, unknown> = {}) {
  const now = today()
  return {
    closed: false,
    today: now,
    company: { slug: 'munar', title: 'Munar', logo_url: null, accent_color: null, whatsapp: '77001234567' },
    guest_name: 'Жалгас',
    booking: {
      status: 'confirmed',
      rental_mode: 'daily',
      check_in: `${now}T14:00:00`,
      check_out: `${addDays(now, 2)}T12:00:00`,
      adults: 1,
      total: 40000,
      paid: 10000,
      remaining: 30000,
      ...booking,
    },
    flat: {
      name: 'Т13 у Байтерека',
      address: 'Астана, Кабанбай батыра 11',
      latitude: 51.12,
      longitude: 71.43,
      map_url: null,
      check_in_hour: 14,
      check_out_hour: 12,
      house_rules: 'Не курить',
      check_out_instructions: 'Ключи оставьте на столе',
    },
    access: null,
    lead_hours: 24,
    ...over,
  }
}

async function open(page: Page, body: object) {
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  await page.route(`**/api/v1/public/guest/${CODE}`, (route) => route.fulfill({ json: body }))
  await page.goto(`/g/${CODE}`)
}

/** The page on its «In the flat» stage, where the minibar is. */
async function openStay(page: Page, body: object) {
  await open(page, body)
  await page.getByRole('tab', { name: 'В квартире' }).click()
}

test('with a debt the guest sees what is left and a button to pay, not the door code', async ({ page }) => {
  await open(page, answer())
  await expect(page.getByRole('heading', { name: 'Т13 у Байтерека' })).toBeVisible()
  await expect(page.getByText('Здравствуйте, Жалгас!')).toBeVisible()
  await expect(page.getByTestId('guest-remaining')).toContainText('30')
  await expect(page.getByRole('link', { name: '2ГИС' })).toHaveAttribute('href', 'https://2gis.kz/geo/71.43,51.12')
  const pay = page.getByRole('link', { name: 'Написать, чтобы оплатить' })
  const href = decodeURIComponent((await pay.getAttribute('href'))!)
  expect(href).toContain('https://wa.me/77001234567?text=')
  expect(href).toContain('Я Жалгас')
  expect(href).toContain('кв. Т13 у Байтерека')
  expect(href).toContain('Подскажите реквизиты')
  // The trip card: two nights, and what is left on its chip.
  await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText('2 ночи')
  await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText('Осталось 30 000 ₸')
  // How to get in waits: what it takes is said, the code is not there. Check-in is
  // today, so the hours have come and only the payment is missing.
  const checkIn = page.getByRole('region', { name: 'Как заселиться' })
  await expect(checkIn).toContainText('Полная оплата брони')
  await expect(checkIn).toContainText('До заезда меньше 24 ч')
  await expect(checkIn.getByRole('button', { name: /Скопировать/ })).toHaveCount(0)
  // The arrival day: "I can't get in" is there and stands out.
  const stuck = page.getByRole('region', { name: 'Не могу войти' })
  await expect(stuck).toHaveClass(/bg-red-700/)
  await expect(stuck.getByRole('link', { name: 'Написать' })).toHaveAttribute('href', /wa\.me\/77001234567/)
  await expect(stuck.getByRole('link', { name: 'Позвонить' })).toHaveAttribute('href', 'tel:+77001234567')
  // Every other reason to write is in one sheet, each with its text ready.
  await page.getByRole('button', { name: 'Написать' }).click()
  const help = page.getByRole('dialog', { name: 'Связь с нами' })
  await expect(help.getByRole('link', { name: 'Продлить проживание' })).toBeVisible()
  // The most pressing one first, and a call at the end: some things do not wait for a chat.
  await expect(help.getByRole('link').first()).toHaveText('Не могу войти')
  await expect(help.getByRole('link', { name: 'Позвонить' })).toHaveAttribute('href', 'tel:+77001234567')
  // Free to cancel until check-in, as the rules say: the way to do it is here.
  await expect(help.getByRole('link', { name: 'Отменить бронь' })).toBeVisible()
})

test('paid in full: how to get in, the Wi-Fi and the guest facts', async ({ page }) => {
  await open(
    page,
    answer(
      { access: { instructions: 'Подъезд 2, сейф у двери', wifi_name: 'T13', wifi_password: 'secret-wifi', facts: ['Код сейфа 4512'] } },
      { paid: 40000, remaining: 0 },
    ),
  )
  await expect(page.getByRole('heading', { name: 'Как заселиться' })).toBeVisible()
  await expect(page.getByText('Код сейфа 4512')).toBeVisible()
  await expect(page.getByText('secret-wifi')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Скопировать: Wi-Fi, пароль' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText('Оплачено')
  await expect(page.getByRole('link', { name: 'Написать, чтобы оплатить' })).toHaveCount(0)

  // A tablet (11 Dec): one column of 720px in the middle, as an app the guest keeps open.
  const trip = page.getByRole('region', { name: 'Ваша поездка' })
  await page.setViewportSize({ width: 900, height: 800 })
  await expect.poll(async () => Math.round((await trip.boundingBox())!.width)).toBe(704)
  // The middle of the page's own room, the body's box: a scrollbar that takes room (Windows, Linux)
  // stands beside it. The root's clientWidth counts the scrollbar's gutter in on Linux Chromium.
  const { x, width } = (await trip.boundingBox())!
  const room = await page.evaluate(() => {
    const { left, width } = document.body.getBoundingClientRect()
    return left + width / 2
  })
  expect(Math.abs(x + width / 2 - room)).toBeLessThan(2)

  // A laptop (26 Dec): the way there on the start, the code and the Wi-Fi in a column beside it.
  await page.setViewportSize({ width: 1280, height: 800 })
  const address = page.getByRole('region', { name: 'Адрес' })
  const wayIn = page.getByRole('region', { name: 'Как заселиться' })
  await expect.poll(async () => (await wayIn.boundingBox())!.x > (await address.boundingBox())!.x + (await address.boundingBox())!.width).toBe(true)
  expect(Math.abs((await wayIn.boundingBox())!.y - (await address.boundingBox())!.y)).toBeLessThan(2)
})

test('on the day of arrival the page goes as the guest does: the code, the address, the path, the door', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await open(
    page,
    answer(
      {
        access: { instructions: 'Подъезд 2', wifi_name: 'T13', wifi_password: 'secret-wifi', facts: [], door_code: '4829#', door: [{ url: 'https://example.com/lock.jpg', caption: 'Замок' }] },
        path: [{ url: 'https://example.com/yard.jpg', caption: 'Калитка во двор' }],
      },
      { paid: 40000, remaining: 0 },
    ),
  )
  const top = async (part: Locator) => (await part.boundingBox())!.y
  const parts = [
    page.getByTestId('door-code'),
    page.getByRole('region', { name: 'Адрес' }),
    page.getByRole('region', { name: 'Путь до двери' }),
    page.getByRole('region', { name: 'Как открыть дверь' }),
    page.getByRole('region', { name: 'Не могу войти' }),
    page.getByText('secret-wifi'),
  ]
  const tops = []
  for (const part of parts) tops.push(await top(part))
  expect(tops).toEqual([...tops].sort((a, b) => a - b))
})

test('paid in full, the stay\'s door code stands first in the way in, large, with a copy button', async ({ page }) => {
  await open(
    page,
    answer(
      { access: { instructions: 'Подъезд 2', wifi_name: null, wifi_password: null, facts: [], door_code: '4829#' } },
      { paid: 40000, remaining: 0 },
    ),
  )
  const code = page.getByTestId('door-code')
  await expect(code).toContainText('Код двери')
  await expect(code.locator('b')).toHaveText('4829#')
  expect(await code.locator('b').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(28)
  await expect(code.getByRole('button', { name: 'Скопировать: Код двери' })).toBeVisible()
  // First in the block: above the host's words.
  const codeBox = (await code.boundingBox())!
  const words = (await page.getByText('Подъезд 2').boundingBox())!
  expect(codeBox.y).toBeLessThan(words.y)
  // No code set: no code block, and nothing before payment.
  await open(page, answer({ access: { instructions: 'Подъезд 2', wifi_name: null, wifi_password: null, facts: [] } }, { paid: 40000, remaining: 0 }))
  await expect(page.getByTestId('door-code')).toHaveCount(0)
})

test('on the departure day «I have left» tells Day first, then opens WhatsApp', async ({ page }) => {
  const left: string[] = []
  await page.route(`**/api/v1/public/guest/${CODE}/checked-out`, (route) => {
    left.push(route.request().method())
    return route.fulfill({ json: { cleaning_created: true } })
  })
  await page.route('https://wa.me/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>WhatsApp</p>' }))
  const now = today()
  await open(page, answer({}, { check_in: `${addDays(now, -2)}T14:00:00`, check_out: `${now}T12:00:00`, paid: 40000, remaining: 0 }))
  // Asked first: a slip of the finger sends nobody to clean a flat the guest is still in.
  await page.getByRole('button', { name: 'Сообщить о выезде' }).click()
  const ask = page.getByRole('dialog', { name: 'Вы уже вышли из квартиры?' })
  await ask.getByRole('button', { name: 'Ещё нет' }).click()
  await expect(ask).toHaveCount(0)
  expect(left).toEqual([])
  await page.getByRole('button', { name: 'Сообщить о выезде' }).click()
  // A double tap tells Day once.
  await ask.getByRole('button', { name: 'Да, мы вышли' }).dblclick()
  await page.waitForURL('https://wa.me/**')
  expect(left).toEqual(['POST'])
  expect(decodeURIComponent(page.url())).toContain('Мы выехали. Ключи:')
})

test('with no WhatsApp for the company «I have left» still tells Day, and says the host knows', async ({ page }) => {
  const left: string[] = []
  let fail = true
  await page.route(`**/api/v1/public/guest/${CODE}/checked-out`, (route) => {
    left.push(route.request().method())
    return fail ? route.fulfill({ status: 503, json: { detail: 'down' } }) : route.fulfill({ json: { cleaning_created: true } })
  })
  const now = today()
  await open(page, answer(
    { company: { slug: 'munar', title: 'Munar', logo_url: null, accent_color: null, whatsapp: null } },
    { check_in: `${addDays(now, -2)}T14:00:00`, check_out: `${now}T12:00:00`, paid: 40000, remaining: 0 },
  ))
  const tell = page.getByRole('button', { name: 'Сообщить о выезде' })
  // A failed request says so and lets the guest try again.
  const yes = page.getByRole('button', { name: 'Да, мы вышли' })
  await tell.click()
  await yes.click()
  await expect(page.getByRole('alert')).toHaveText('Не получилось отправить. Проверьте интернет и попробуйте ещё раз.')
  fail = false
  await tell.click()
  await yes.click()
  await expect(page.getByRole('status').filter({ hasText: 'Мы знаем, что вы выехали.' })).toBeVisible()
  await expect(tell).toHaveCount(0)
  expect(left).toEqual(['POST', 'POST'])
})

test('a hold that ran out shows no deposit «not paid yet»', async ({ page }) => {
  await open(page, answer(
    { closed: true, deposit: { amount: 10000, status: 'pending', held: 0 } },
    { status: 'cancelled' },
  ))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Залог' })).toHaveCount(0)
})

test('the hello says the first name alone, and the stay\'s dates sit by the flat', async ({ page }) => {
  await open(page, answer({ guest_name: 'Дана Каримова' }, { check_in: '2026-12-04T14:00:00', check_out: '2026-12-06T12:00:00' }))
  await expect(page.getByText('Здравствуйте, Дана!')).toBeVisible()
  await expect(page.getByText(/^4–6 дек/)).toBeVisible()
})

test('on a narrow phone the help bar says «Need help?» whole, beside the button to the host', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  for (const [lang, label, button] of [['ru', 'Нужна помощь?', 'Написать нам'], ['kz', 'Көмек керек пе?', 'Бізге жазу']]) {
    await page.addInitScript((l) => localStorage.setItem('guest-language', l), lang)
    await page.route(`**/api/v1/public/guest/${CODE}`, (route) => route.fulfill({ json: answer() }))
    await page.goto(`/g/${CODE}`)
    const help = page.getByText(label, { exact: true })
    await expect(page.getByRole('button', { name: button })).toBeVisible()
    // Nothing cut, and on one line: the label's text fits its box.
    expect(await help.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
    expect((await help.boundingBox())!.height).toBeLessThan(30)
  }
})

test('a closed booking says so and keeps only the contact', async ({ page }) => {
  await open(page, answer({ closed: true, flat: { name: 'Т13 у Байтерека' } }, { status: 'checked_out' }))
  await expect(page.getByText('Бронь закрыта. Если остались вопросы, напишите нам.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Документы для отчётности' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Задать вопрос' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Адрес' })).toHaveCount(0)
})

test('the page speaks three languages and a dead link says so', async ({ page }) => {
  await page.route('**/api/v1/public/guest/nosuchcodeatall0', (route) => route.fulfill({ status: 404, json: { detail: 'Not found' } }))
  await page.addInitScript(() => localStorage.setItem('guest-language', 'de'))
  await page.goto('/g/nosuchcodeatall0')
  // German is not one of the panel's languages: English.
  await expect(page.getByText('This link was not found. Write to the host for a new one.')).toBeVisible()
  await page.getByRole('button', { name: /Language/ }).click()
  await expect(page.getByRole('radio')).toHaveCount(3)
})

const MENU = [
  { id: 'p-cola', name: 'Кола 0,5', category: 'Напитки', description: null, photo_url: null, price: 800, max_quantity: 2 },
  { id: 'p-nuts', name: 'Арахис', category: 'Снеки', description: null, photo_url: null, price: 600, max_quantity: 20 },
]

test('during the stay the guest fills a cart, sends the order and WhatsApp opens with it', async ({ page }) => {
  const sent: unknown[] = []
  await page.route(`**/api/v1/public/guest/${CODE}/orders`, async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { number: 7, total: 2200, whatsapp_url: 'https://wa.me/77001234567?text=order' } })
  })
  await page.route('https://wa.me/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>WhatsApp</p>' }))
  await openStay(page, answer({ menu: MENU }, { paid: 40000, remaining: 0 }))

  const minibar = page.getByRole('region', { name: 'Мини-бар' })
  await minibar.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  await minibar.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  // Two are left: no third.
  await expect(minibar.getByRole('button', { name: 'Добавить: Кола 0,5' })).toBeDisabled()
  await minibar.getByRole('button', { name: 'Добавить: Арахис' }).click()
  await minibar.getByRole('button', { name: /Корзина: 3 шт\./ }).click()

  const sheet = page.getByRole('dialog', { name: 'Ваш заказ' })
  await expect(sheet.getByTestId('cart-total')).toContainText('2 200')
  // One way to pay (a new company's: the invoice): said, not asked.
  await expect(sheet.getByText('Мы подтвердим заказ и пришлём счёт в приложение Kaspi на ваш номер. Привезём после оплаты.')).toBeVisible()
  await expect(sheet.getByRole('radio')).toHaveCount(0)
  await sheet.getByRole('textbox').fill('без льда')
  await sheet.getByRole('button', { name: 'Отправить заказ' }).click()
  await page.waitForURL('https://wa.me/**')
  expect(sent).toEqual([
    {
      items: [
        { product_id: 'p-cola', quantity: 2 },
        { product_id: 'p-nuts', quantity: 1 },
      ],
      note: 'без льда',
      language: 'ru',
      billing: 'invoice',
    },
  ])
})

test('with both ways the guest chooses, sees the orders state and reads what is owed from the server', async ({ page }) => {
  const sent: { billing?: string }[] = []
  await page.route(`**/api/v1/public/guest/${CODE}/orders`, async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { number: 9, total: 800, whatsapp_url: null } })
  })
  const orders = [
    { number: 8, status: 'new', billing: 'booking', payment_status: null, invoiced: false, total: 1200, lines: ['Кола 0,5', 'Арахис'] },
    { number: 6, status: 'accepted', billing: 'booking', payment_status: null, invoiced: false, total: 800, lines: ['Кола 0,5'] },
    { number: 7, status: 'awaiting_payment', billing: 'invoice', payment_status: null, invoiced: true, total: 600, lines: ['Арахис'] },
  ]
  const minibar = { billings: ['invoice', 'booking'], opens: null, closes: null, open_now: true }
  // The server owes the confirmed one (№6), not the new one (№8).
  await openStay(page, answer({ menu: MENU, minibar, orders }, { paid: 40000, orders_due: 800, remaining: 800 }))

  const region = page.getByRole('region', { name: 'Мини-бар' })
  const listed = page.getByRole('region', { name: 'Ваши заказы' }).getByTestId('guest-order')
  await expect(listed).toHaveCount(3)
  await expect(listed.first()).toContainText('К оплате с бронью до выезда')
  await expect(listed.first()).toContainText('Ждём подтверждения')
  await expect(listed.last()).toContainText('Счёт в Kaspi, оплатите')
  // The page shows the server's figure and adds nothing of its own.
  await expect(page.getByTestId('guest-remaining')).toHaveText('800 ₸')
  await expect(page.getByTestId('guest-orders-due')).toHaveText('Заказы · 800 ₸ · с бронью')

  await region.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  await region.getByRole('button', { name: /Корзина: 1 шт\./ }).click()
  const sheet = page.getByRole('dialog', { name: 'Ваш заказ' })
  await expect(sheet.getByRole('radio', { name: /Оплачу по счёту/ })).toBeChecked()
  await sheet.getByRole('radio', { name: /Добавить к оплате брони/ }).check()
  await sheet.getByRole('button', { name: 'Отправить заказ' }).click()
  await expect(page.getByText('Заказ №9 отправлен. Скоро ответим.')).toBeVisible()
  expect(sent.map((body) => body.billing)).toEqual(['booking'])
})

test('the guest calls off an order still waiting, after a yes; the host has the rest', async ({ page }) => {
  const cancelled: string[] = []
  await page.route(`**/api/v1/public/guest/${CODE}/orders/*/cancel`, async (route) => {
    cancelled.push(new URL(route.request().url()).pathname)
    await route.fulfill({ json: { number: 8, status: 'cancelled' } })
  })
  const orders = [
    { number: 8, status: 'awaiting_payment', billing: 'invoice', payment_status: null, invoiced: true, total: 1200, lines: ['Кола 0,5'] },
    { number: 7, status: 'accepted', billing: 'invoice', payment_status: 'paid', invoiced: true, total: 600, lines: ['Арахис'] },
  ]
  await openStay(page, answer({ menu: MENU, orders }, { paid: 40000, remaining: 0 }))
  const listed = page.getByRole('region', { name: 'Ваши заказы' }).getByTestId('guest-order')
  await expect(listed.last().getByRole('button', { name: 'Отменить' })).toHaveCount(0)
  await listed.first().getByRole('button', { name: 'Отменить' }).click()
  // Asked right under the order, in the page's own look; nothing is sent before the answer.
  const ask = listed.first().getByRole('group', { name: 'Отменить заказ №8?' })
  await expect(ask).toBeVisible()
  expect(cancelled).toEqual([])
  await ask.getByRole('button', { name: 'Да, отменить' }).click()
  await expect.poll(() => cancelled).toEqual([`/api/v1/public/guest/${CODE}/orders/8/cancel`])
})

test('outside the hours the guest sees when ordering opens and cannot send', async ({ page }) => {
  const minibar = { billings: ['invoice'], opens: '10:00:00', closes: '02:00:00', open_now: false }
  await openStay(page, answer({ menu: MENU, minibar }))
  const region = page.getByRole('region', { name: 'Мини-бар' })
  await expect(region.getByText('Сейчас заказы не принимаем. Откроемся в 10:00.')).toBeVisible()
  await region.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  await region.getByRole('button', { name: /Корзина: 1 шт\./ }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Отправить заказ' })).toBeDisabled()
})

test('an order the stock cannot cover is refused with a reason, and nothing opens', async ({ page }) => {
  await page.route(`**/api/v1/public/guest/${CODE}/orders`, (route) =>
    route.fulfill({ status: 409, json: { detail: 'Not enough Кола 0,5: 1 left' } }),
  )
  await openStay(page, answer({ menu: MENU }))
  const minibar = page.getByRole('region', { name: 'Мини-бар' })
  await minibar.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  await minibar.getByRole('button', { name: /Корзина: 1 шт\./ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Отправить заказ' }).click()
  await expect(page.getByRole('alert')).toHaveText('Чего-то уже нет в нужном количестве. Меню обновлено, проверьте заказ.')
  await expect(page).toHaveURL(new RegExp(`/g/${CODE}$`))
})

test('orders on the tab are owed with the stay, and said apart', async ({ page }) => {
  await openStay(page, answer({ menu: MENU }, { paid: 40000, orders_due: 1600, remaining: 1600 }))
  await expect(page.getByTestId('guest-remaining')).toContainText('1 600')
  await expect(page.getByTestId('guest-orders-due')).toHaveText('Заказы · 1 600 ₸ · с бронью')
  await expect(page.getByRole('link', { name: 'Написать, чтобы оплатить' })).toBeVisible()
})

test('outside the stay there is no minibar', async ({ page }) => {
  await open(page, answer({ menu: null }))
  await expect(page.getByRole('heading', { name: 'Т13 у Байтерека' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Мини-бар' })).toHaveCount(0)
})

test('an empty minibar is not shown; the guest\'s orders still are', async ({ page }) => {
  await openStay(page, answer({ menu: [] }))
  await expect(page.getByRole('tab', { name: 'В квартире' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Мини-бар' })).toHaveCount(0)

  const orders = [{ number: 3, status: 'delivered', billing: 'invoice', payment_status: 'paid', invoiced: true, total: 600, lines: ['Арахис'] }]
  await openStay(page, answer({ menu: [], orders }))
  await expect(page.getByRole('region', { name: 'Мини-бар' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Ваши заказы' }).getByTestId('guest-order')).toHaveCount(1)
})

test('before the stay the page opens on getting in: the days to wait and when the door code comes', async ({ page }) => {
  const now = today()
  await open(page, answer({}, { check_in: `${addDays(now, 3)}T14:00:00`, check_out: `${addDays(now, 5)}T12:00:00` }))
  await expect(page.getByRole('tab', { name: 'Заселение' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText('Через 3 дня')
  // Locked, the tile says when the door code comes, in the owner's words.
  await expect(page.getByRole('region', { name: 'Как заселиться' })).toContainText('Код двери появится на странице брони после полной оплаты, ближе к заезду')
})

test('on the departure day the host instructions are a checklist the guest ticks', async ({ page }) => {
  const now = today()
  const instructions = 'Выключите свет\n- Закройте окна'
  await open(page, answer({ flat: { ...answer().flat, check_out_instructions: instructions } }, {
    check_in: `${addDays(now, -2)}T14:00:00`, check_out: `${now}T12:00:00`, paid: 40000, remaining: 0,
  }))
  await expect(page.getByRole('tab', { name: 'Выезд' })).toHaveAttribute('aria-selected', 'true')
  // The check-out card is dark with white words, never white on white.
  const leaveCard = page.getByTestId('leave-card')
  await expect(leaveCard).toContainText('до 12:00')
  await expect(leaveCard).toHaveCSS('background-color', 'rgb(17, 17, 20)')
  await expect(page.getByText('0 из 2')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Закройте окна' }).check()
  await expect(page.getByText('1 из 2')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Выключите свет' }).check()
  await expect(page.getByText('Всё готово, можно выезжать')).toBeVisible()
})

test('paid in full, the guest sees the way to the door step by step, the entrance and the flat number, and a taxi', async ({ page }) => {
  await open(
    page,
    answer(
      {
        flat: { ...answer().flat, complex_name: 'Auezov City', floor: 10 },
        access: {
          instructions: 'Код двери 4821', wifi_name: 'T13', wifi_password: 'secret-wifi', facts: [],
          entrance: '2', block: null, apartment_number: '54',
        },
        path: [
          { url: 'https://example.com/yard.jpg', caption: 'Калитка во двор' },
          { url: 'https://example.com/door.jpg', caption: 'Дверь и замок' },
        ],
      },
      { paid: 40000, remaining: 0 },
    ),
  )
  const path = page.getByRole('region', { name: 'Путь до двери' })
  await expect(path.getByRole('listitem')).toHaveCount(2)
  await expect(path.getByRole('listitem').first()).toContainText('Калитка во двор')
  const address = page.getByRole('region', { name: 'Адрес' })
  await expect(address).toContainText('Auezov City · подъезд 2 · 10 этаж · кв. 54')
  await expect(address.getByRole('link', { name: 'Вызвать такси сюда' })).toHaveAttribute('href', /end-lat=51\.12&end-lon=71\.43/)
})

test('paid in full, the lock video stands by the way in and «how to use» in the flat', async ({ page }) => {
  await open(
    page,
    answer(
      {
        access: {
          instructions: 'Код двери 4821', wifi_name: null, wifi_password: null, facts: [],
          door: [{ url: 'https://example.com/lock.mp4?sig=1', caption: 'Наберите код и нажмите #', kind: 'video' }],
          howto: [
            { url: 'https://example.com/ac.mp4?sig=1', caption: 'Кондиционер', kind: 'video' },
            { url: 'https://example.com/stove.jpg?sig=1', caption: 'Плита', kind: 'photo' },
          ],
        },
        path: [{ url: 'https://example.com/yard.mp4?sig=1', caption: 'Калитка во двор', kind: 'video' }],
      },
      { paid: 40000, remaining: 0 },
    ),
  )
  const door = page.getByRole('region', { name: 'Как открыть дверь' })
  await expect(door).toContainText('Наберите код и нажмите #')
  // The tile shows the video's first frame; a tap plays it in the page (guest-checkin-viewer).
  await expect(door.getByRole('button', { name: 'Наберите код и нажмите #' })).toBeVisible()
  await expect(door.locator('video')).toHaveAttribute('src', 'https://example.com/lock.mp4?sig=1#t=0.1')
  // A step of the way in may be a video too: never a broken picture.
  const path = page.getByRole('region', { name: 'Путь до двери' })
  await expect(path.locator('video')).toHaveCount(1)
  await expect(path.locator('img')).toHaveCount(0)
  // «How to use» waits for the stay's tab.
  await expect(page.getByRole('region', { name: 'Как пользоваться' })).toHaveCount(0)
  await page.getByRole('tab', { name: 'В квартире' }).click()
  const howto = page.getByRole('region', { name: 'Как пользоваться' })
  await expect(howto.getByRole('listitem')).toHaveCount(2)
  await expect(howto.locator('video')).toHaveCount(1)
  await expect(howto.getByRole('img', { name: 'Плита' })).toBeVisible()
})

test('during the stay the guest sees what is near and how far', async ({ page }) => {
  await openStay(page, answer({
    flat: { ...answer().flat, nearby: [
      { name: 'Аптека у калитки', minutes: 1, by: 'walk' },
      { name: 'Аэропорт', minutes: 35, by: 'car' },
    ] },
  }))
  const near = page.getByRole('region', { name: 'Рядом' })
  await expect(near.getByRole('listitem')).toHaveCount(2)
  await expect(near.getByRole('listitem').first()).toContainText('1 мин пешком')
  await expect(near.getByRole('listitem').last()).toContainText('35 мин на машине')
})

test('a guest who pays on arrival sees the path to the door, and the code still waits for the payment', async ({ page }) => {
  await open(page, answer({ path: [
    { url: 'https://example.com/road.mp4?sig=1', caption: 'От светофора до дома', kind: 'video' },
    { url: 'https://example.com/yard.jpg?sig=1', caption: 'Калитка во двор' },
  ] }))
  const path = page.getByRole('region', { name: 'Путь до двери' })
  await expect(path.getByRole('listitem')).toHaveCount(2)
  await expect(path.getByRole('button', { name: 'От светофора до дома' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Как заселиться' })).toContainText('Код двери появится на странице брони после полной оплаты')
  await expect(page.getByRole('region', { name: 'Как открыть дверь' })).toHaveCount(0)
})

test('before payment the address keeps the entrance and the flat number back', async ({ page }) => {
  await open(page, answer({ flat: { ...answer().flat, complex_name: 'Auezov City', floor: 10 } }))
  const address = page.getByRole('region', { name: 'Адрес' })
  await expect(address).toContainText('Auezov City · 10 этаж')
  await expect(address).not.toContainText('кв.')
  await expect(page.getByRole('region', { name: 'Путь до двери' })).toHaveCount(0)
})

test('on check-out the guest sees the deposit coming back and the flat to book again', async ({ page }) => {
  const now = today()
  await open(
    page,
    answer(
      { deposit: { amount: 10000, status: 'paid', held: 0 }, flat: { ...answer().flat, code: 'vk7nys9' } },
      { check_in: `${addDays(now, -2)}T14:00:00`, check_out: `${now}T12:00:00`, paid: 40000, remaining: 0 },
    ),
  )
  const deposit = page.getByRole('region', { name: 'Залог' })
  await expect(deposit).toContainText('10 000 ₸')
  await expect(deposit).toContainText('Вернём в течение дня после выезда')
  await expect(deposit).toContainText('Проверяем квартиру')
  await expect(page.getByRole('link', { name: 'Открыть страницу квартиры' })).toHaveAttribute('href', '/munar/vk7nys9')
})

test('during the stay «extend» says until when the flat is free', async ({ page }) => {
  const now = today()
  await open(page, answer({}, {
    check_in: `${addDays(now, -1)}T14:00:00`, check_out: `${addDays(now, 2)}T12:00:00`, paid: 40000, remaining: 0,
    free_until: addDays(now, 5),
  }))
  await expect(page.getByRole('tab', { name: 'В квартире' })).toHaveAttribute('aria-selected', 'true')
  // A real date, as the guest reads it: never «Invalid Date».
  await expect(page.getByRole('link', { name: /Продлить проживание/ })).toContainText(/свободно до \d{1,2} [а-я]+$/)
})

test('a late check-out the flat sells says until when and for how much, and asks for it in WhatsApp', async ({ page }) => {
  const now = today()
  const stay = { check_in: `${addDays(now, -1)}T14:00:00`, check_out: `${addDays(now, 2)}T12:00:00`, paid: 40000, remaining: 0 }
  await open(page, answer({ late_check_out: { until_hour: 15, price: 5000 } }, stay))
  const late = page.getByRole('link', { name: /Поздний выезд/ })
  await expect(late).toContainText(/до 15:00 · 5\s000\s₸/)
  const text = decodeURIComponent((await late.getAttribute('href'))!.split('text=')[1])
  expect(text).toMatch(/Хочу выехать позже, до 15:00, за 5\s000\s₸\. Можно\?/)
  // The day is someone else's: the server offers nothing, and the button only asks.
  await page.unrouteAll()
  await open(page, answer({}, stay))
  const ask = page.getByRole('link', { name: /Поздний выезд/ })
  await expect(ask).not.toContainText('15:00')
  expect(decodeURIComponent((await ask.getAttribute('href'))!.split('text=')[1])).toContain('Можно выехать позже 12:00?')
})

test('a deposit kept line by line shows each sum, why and its photo', async ({ page }) => {
  await open(page, answer({
    deposit: {
      amount: 10000, status: 'partially_held', held: 4500, deductions: [
        { amount: 3000, reason: 'Разбит бокал', photos: ['https://example.com/glass.jpg?sig=1'] },
        { amount: 1500, reason: 'Пятно на диване', photos: [] },
      ],
    },
  }, { status: 'checked_out', paid: 40000, remaining: 0 }))
  await page.getByRole('tab', { name: 'Выезд' }).click()
  const lines = page.getByTestId('deposit-deductions')
  await expect(lines.getByRole('listitem')).toHaveCount(2)
  await expect(lines.getByRole('listitem').first()).toContainText(/Разбит бокал\s*3\s000\s₸/)
  await expect(lines.getByRole('img', { name: 'Разбит бокал, фото 1' })).toHaveAttribute('src', 'https://example.com/glass.jpg?sig=1')
  // The photo opens over the page, not in a tab of its own.
  await lines.getByRole('button', { name: 'Разбит бокал, фото 1' }).click()
  await expect(page.getByRole('dialog', { name: 'Фото' }).getByTestId('photo-caption')).toHaveText('Разбит бокал')
})

test('a deposit kept in part says what comes back and what was kept', async ({ page }) => {
  const now = today()
  await open(page, answer({ deposit: { amount: 10000, status: 'partially_held', held: 3000 } }, {
    check_in: `${addDays(now, -2)}T14:00:00`, check_out: `${now}T12:00:00`, paid: 40000, remaining: 0,
  }))
  await expect(page.getByRole('region', { name: 'Залог' })).toContainText('Вернём 7 000 ₸, удержали 3 000 ₸')
})

test('with no address yet the complex and the floor still show', async ({ page }) => {
  await open(page, answer({ flat: { ...answer().flat, address: null, latitude: null, longitude: null, complex_name: 'Auezov City', floor: 10 } }))
  await expect(page.getByRole('region', { name: 'Адрес' })).toContainText('Auezov City · 10 этаж')
})

test('a closed booking still shows the deposit coming back and the flat to book again', async ({ page }) => {
  await open(page, answer(
    { closed: true, flat: { name: 'Т13 у Байтерека', code: 'vk7nys9' }, deposit: { amount: 10000, status: 'returned', held: 0 } },
    { status: 'checked_out' },
  ))
  await expect(page.getByRole('region', { name: 'Залог' })).toContainText('Залог вернули')
  await expect(page.getByRole('link', { name: 'Открыть страницу квартиры' })).toHaveAttribute('href', '/munar/vk7nys9')
})

test('the cart waits while the guest looks at another stage', async ({ page }) => {
  await openStay(page, answer({ menu: MENU }, { paid: 40000, remaining: 0 }))
  const minibar = page.getByRole('region', { name: 'Мини-бар' })
  await minibar.getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  await page.getByRole('tab', { name: 'Заселение' }).click()
  await page.getByRole('tab', { name: 'В квартире' }).click()
  await expect(minibar.getByRole('button', { name: /Корзина: 1 шт\./ })).toBeVisible()
})

test.describe('a phone in another time zone', () => {
  test.use({ timezoneId: 'Asia/Tokyo' })

  test('counts down to check-in by the company\'s clock, not the phone\'s', async ({ page }) => {
    const now = today()
    // An hour to check-in on the company's clock; Tokyo is four hours ahead of Almaty.
    await open(page, answer({ now: `${now}T13:00:00` }, { check_in: `${now}T14:00:00` }))
    await expect(page.getByRole('region', { name: 'Ваша поездка' })).toContainText(/Через (1 ч 0|0 ч 59) мин/)
  })
})

test('before anything is paid the guest sees the complex and when the address comes', async ({ page }) => {
  await open(
    page,
    answer(
      {
        address_open: false,
        flat: { ...answer().flat, address: null, latitude: null, longitude: null, complex_name: 'Auezov City' },
      },
      { status: 'pending', paid: 0, remaining: 40000 },
    ),
  )
  const where = page.getByRole('region', { name: 'Адрес' })
  await expect(where).toContainText('Auezov City')
  await expect(where).toContainText('Точный адрес, этаж и карта появятся здесь после оплаты залога.')
  await expect(where).not.toContainText('Кабанбай')
  await expect(where.getByRole('link')).toHaveCount(0)
})

test('once the address is open the hint is gone', async ({ page }) => {
  await open(page, answer({ address_open: true }))
  const where = page.getByRole('region', { name: 'Адрес' })
  await expect(where).toContainText('Астана, Кабанбай батыра 11')
  await expect(where).not.toContainText('после оплаты залога')
})

test('the booking page says where to leave the car', async ({ page }) => {
  await open(page, answer({ address_open: true, flat: { ...answer().flat, parking: 'Бесплатно во дворе' } }))
  await expect(page.getByRole('region', { name: 'Адрес' })).toContainText('Парковка: Бесплатно во дворе')
})

const SERVICES = [
  { id: 's-decor', name: 'Оформление к свиданию', description: 'Шары и свечи', photo_url: null, price: 5000, per_night: false, nights: 1, total: 5000, available: true, reason: null },
  { id: 's-projector', name: 'Проектор', description: null, photo_url: null, price: 5000, per_night: true, nights: 2, total: 10000, available: true, reason: null },
]

test('a service the server turns down leaves the choice with why; the rest and the note stay', async ({ page }) => {
  await page.route(`**/api/v1/public/guest/${CODE}/orders`, (route) =>
    route.fulfill({
      status: 409,
      json: { detail: { code: 'service_unavailable', reason: 'taken', product_id: 's-projector', message: 'Проектор is taken for these dates' } },
    }),
  )
  await open(page, answer({ services: SERVICES }))
  const services = page.getByRole('region', { name: 'Услуги' })
  await services.getByRole('article', { name: 'Оформление к свиданию' }).getByRole('button', { name: 'Выбрать' }).click()
  await services.getByRole('article', { name: 'Проектор' }).getByRole('button', { name: 'Выбрать' }).click()
  await page.getByRole('button', { name: /Выбрано услуг: 2/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Ваш заказ' })
  await sheet.getByRole('textbox').fill('к 19:00, годовщина')
  await sheet.getByRole('button', { name: 'Отправить заказ' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Проектор уже заняли на ваши даты. Убрали из заказа.')
  await expect(sheet.getByTestId('cart-total')).toHaveText('5 000 ₸')
  await expect(sheet.getByRole('textbox')).toHaveValue('к 19:00, годовщина')
})

test('with goods in the minibar cart services wait, and say why', async ({ page }) => {
  await openStay(page, answer({ menu: MENU, services: SERVICES }, { paid: 40000, remaining: 0 }))
  await page.getByRole('region', { name: 'Мини-бар' }).getByRole('button', { name: 'Добавить: Кола 0,5' }).click()
  const services = page.getByRole('region', { name: 'Услуги' })
  await expect(services).toContainText('Сначала отправьте заказ из мини-бара: услуги заказываются отдельно.')
  await expect(services.getByRole('article', { name: 'Проектор' }).getByRole('button', { name: 'Выбрать' })).toBeDisabled()
  // One bar at a time: the minibar's.
  await expect(page.getByRole('button', { name: /Корзина: 1 шт\./ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Выбрано услуг/ })).toHaveCount(0)
})

/** A company's flat with a booking three nights ahead, confirmed; its guest page's code. */
async function stayAhead(request: APIRequestContext): Promise<string> {
  const flat = await (await request.post(`${API_BASE}/properties`, { data: createTestProperty() })).json()
  await request.post(`${API_BASE}/properties/${flat.id}/status`, { data: { target_status: 'active' } })
  await request.put(`${API_BASE}/properties/${flat.id}/pricing`, {
    data: { base_price: 20000, weekend_markup: 0, default_deposit: 0, extra_adult_price: 0, extra_child_price: 0, base_guests: 2 },
  })
  const made = await request.post(`${API_BASE}/bookings`, {
    data: createTestBooking(flat.id, { check_in: futureDate(3), check_out: futureDate(6) }),
  })
  expect(made.ok(), await made.text()).toBeTruthy()
  const booking = await made.json()
  const confirmed = await request.post(`${API_BASE}/bookings/${booking.id}/status`, { data: { status: 'confirmed' } })
  expect(confirmed.ok(), await confirmed.text()).toBeTruthy()
  return booking.guest_url.split('/').pop()
}

async function service(request: APIRequestContext, data: Record<string, unknown>): Promise<string> {
  const made = await request.post(`${API_BASE}/inventory/products`, { data: { kind: 'service', ...data } })
  expect(made.ok(), await made.text()).toBeTruthy()
  return (await made.json()).id
}

async function openGuest(page: Page, code: string) {
  await page.addInitScript(() => localStorage.setItem('guest-language', 'ru'))
  await page.goto(`/g/${code}`)
}

withCompany('a guest whose stay is ahead orders a projector for every night, then sees it ordered', async ({ page, request }) => {
  await service(request, { name: 'Проектор', price: 5000, per_night: true, daily_limit: 2 })
  const code = await stayAhead(request)
  await openGuest(page, code)

  const projector = page.getByRole('region', { name: 'Услуги' }).getByRole('article', { name: 'Проектор' })
  await expect(projector).toContainText('5 000 ₸ за ночь')
  await expect(projector).toContainText('15 000 ₸ за 3 ночи')
  await projector.getByRole('button', { name: 'Выбрать' }).click()
  await expect(projector.getByRole('button', { name: 'Выбрано' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /Выбрано услуг: 1/ }).click()

  const sheet = page.getByRole('dialog', { name: 'Ваш заказ' })
  await expect(sheet.getByTestId('cart-total')).toHaveText('15 000 ₸')
  // Before the stay the panel knows no way to pay: the host writes it.
  await expect(sheet.getByText('Мы подтвердим заказ и напишем, как оплатить.')).toBeVisible()
  await sheet.getByRole('textbox').fill('к 20:00')
  await sheet.getByRole('button', { name: 'Отправить заказ' }).click()

  await expect(page.getByText('Заказ №1 отправлен. Скоро ответим.')).toBeVisible()
  const listed = page.getByRole('region', { name: 'Ваши заказы' }).getByTestId('guest-order')
  await expect(listed).toHaveCount(1)
  await expect(listed).toContainText('Проектор')
  await expect(listed).toContainText('Ждём подтверждения')
  await expect(projector).toContainText('Вы уже заказали')
  await expect(projector.getByRole('button')).toHaveCount(0)
})

withCompany('a service past its lead time says so and cannot be chosen', async ({ page, request }) => {
  // A month ahead is needed; the stay is in three days.
  await service(request, { name: 'Оформление к свиданию', price: 5000, lead_hours: 720 })
  const code = await stayAhead(request)
  await openGuest(page, code)
  const decor = page.getByRole('region', { name: 'Услуги' }).getByRole('article', { name: 'Оформление к свиданию' })
  await expect(decor).toContainText('Уже поздно: эту услугу заказывают заранее')
  await expect(decor.getByRole('button')).toHaveCount(0)
})

withCompany('a projector another booking has on the same dates is taken', async ({ page, request }) => {
  const projector = await service(request, { name: 'Проектор', price: 5000, per_night: true, daily_limit: 1 })
  const code = await stayAhead(request)
  const other = await stayAhead(request)
  const ordered = await request.post(`${API_BASE}/public/guest/${other}/orders`, { data: { items: [{ product_id: projector, quantity: 1 }] } })
  expect(ordered.status(), await ordered.text()).toBe(201)
  await openGuest(page, code)
  const card = page.getByRole('region', { name: 'Услуги' }).getByRole('article', { name: 'Проектор' })
  await expect(card).toContainText('Занято на ваши даты')
  await expect(card.getByRole('button')).toHaveCount(0)
})
