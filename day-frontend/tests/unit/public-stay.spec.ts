/**
 * The flat's page for guests: its calendar month, the price of a stay picked on
 * it, and the language it opens in.
 */

import { expect, test } from '@playwright/test'
import { amenitiesFirst, bookableStay, catalogCard, catalogPromoAsk, catalogSearch, dateRange, fromCatalogInUrl, fromThisWeek, guestLanguage, isHourly, monthCells, nightPrice, offerDates, onAccent, promoCardWords, promoFromUrl, ruleItems, stayDates, stayFromUrl, stayQuote, takenDays, withFromCatalog, withPromo, stickerSecret, withoutSticker } from '../../src/lib/public-stay'

test('a month is laid out from Monday, with blanks before its first day', () => {
  // 1 October 2026 is a Thursday.
  const cells = monthCells(2026, 9)
  expect(cells.slice(0, 4)).toEqual([null, null, null, '2026-10-01'])
  expect(cells.filter(Boolean)).toHaveLength(31)
  expect(cells.at(-1)).toBe('2026-10-31')
})

test('a stay costs its nights, and is free only if each night is', () => {
  const nights = [
    { date: '2026-10-20', price: 25000, free: true },
    { date: '2026-10-21', price: 25000, free: true },
    { date: '2026-10-22', price: 30000, free: false },
  ]
  expect(stayQuote(nights, '2026-10-20', '2026-10-22')).toEqual({ count: 2, total: 50000, free: true })
  expect(stayQuote(nights, '2026-10-21', '2026-10-23')).toEqual({ count: 2, total: 55000, free: false })
  // A night the page does not know (past the loaded months) is not called free.
  expect(stayQuote(nights, '2026-10-21', '2026-10-24').free).toBe(false)
})

test('a stay is booked from the page only when free, long enough and not too long', () => {
  const nights = Array.from({ length: 30 }, (_, n) => ({ date: `2026-11-${String(n + 1).padStart(2, '0')}`, price: 10000, free: n !== 4 }))
  const flat = { nights, min_nights: 2 }
  expect(bookableStay(flat, null, null)).toBeNull()
  expect(bookableStay(flat, '2026-11-01', null)).toBeNull()
  expect(bookableStay(flat, '2026-11-01', '2026-11-02')).toBeNull()
  expect(bookableStay({ nights, min_nights: null }, '2026-11-01', '2026-11-02')?.total).toBe(10000)
  expect(bookableStay(flat, '2026-11-01', '2026-11-03')).toEqual({ count: 2, total: 20000, free: true })
  // The 5th is taken.
  expect(bookableStay(flat, '2026-11-04', '2026-11-07')).toBeNull()
  // 31 nights, all free: the host agrees such a stay in a chat.
  const long = Array.from({ length: 31 }, (_, n) => ({ date: `2026-12-${String(n + 1).padStart(2, '0')}`, price: 10000, free: true }))
  expect(bookableStay({ nights: long, min_nights: null }, '2026-12-01', '2026-12-31')?.count).toBe(30)
  expect(bookableStay({ nights: long, min_nights: null }, '2026-12-01', '2027-01-01')).toBeNull()
})

test('the page opens in the guest\'s choice, else the phone\'s language, else English', () => {
  expect(guestLanguage('kz', 'en-US')).toBe('kz')
  expect(guestLanguage(null, 'ru-RU')).toBe('ru')
  expect(guestLanguage(null, 'kk-KZ')).toBe('kz')
  expect(guestLanguage(null, 'en-GB')).toBe('en')
  // A tourist reads English sooner than Russian.
  expect(guestLanguage(null, 'fr-FR')).toBe('en')
  expect(guestLanguage('xx', null)).toBe('en')
})

test("a stay's dates read as one range, and as two dates where the browser has no ranges", () => {
  expect(stayDates('ru-RU', '2026-10-20', '2026-10-22')).toBe('20–22 октября')
  expect(stayDates('ru-RU', '2026-10-30', '2026-11-02')).toBe('30 октября – 2 ноября')
  const range = Intl.DateTimeFormat.prototype.formatRange
  try {
    // Safari before 14.1.
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'formatRange', { value: undefined, configurable: true, writable: true })
    expect(stayDates('ru-RU', '2026-10-20', '2026-10-22')).toBe('20 октября – 22 октября')
  } finally {
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'formatRange', { value: range, configurable: true, writable: true })
  }
})

test('an hourly link shows its day and hours as written, never shifted by the zone', () => {
  const offer = {
    code: 'abc', guest: null, phone: '', check_in: '2030-10-20', check_out: '2030-10-21', nights: 0,
    rental_mode: 'hourly' as const, starts_at: '2030-10-20T15:00:00', ends_at: '2030-10-20T18:30:00', hours: 4,
    guests: 2, flats: [], booking: null,
  }
  expect(isHourly(offer)).toBe(true)
  expect(offerDates('ru', offer)).toBe('20 октября, 15:00–18:30')
  expect(offerDates('en', offer)).toBe('October 20, 15:00–18:30')
  // Past midnight: both days.
  const late = { ...offer, starts_at: '2030-10-20T22:00:00', ends_at: '2030-10-21T02:00:00' }
  expect(offerDates('ru', late)).toBe('20 октября, 22:00 – 21 октября, 02:00')
  // A link by the night keeps its dates.
  const nightly = { ...offer, rental_mode: 'daily' as const, starts_at: null, ends_at: null }
  expect(isHourly(nightly)).toBe(false)
  expect(offerDates('ru', nightly)).toBe(stayDates('ru', '2030-10-20', '2030-10-21'))
})

test('a button reads on the company color: dark text on a light one', () => {
  expect(onAccent('#047857')).toBe('#ffffff')
  expect(onAccent('#facc15')).toBe('#111827')
  expect(onAccent('#ffffff')).toBe('#111827')
  expect(onAccent('#1e3a8a')).toBe('#ffffff')
})

test("the flat's page takes the secret of the sticker in the flat, from a tag or a QR code", () => {
  expect(stickerSecret('?nfc=s0123456789abcdef')).toBe('s0123456789abcdef')
  expect(stickerSecret('?utm_source=x&qr=s0123456789abcdef')).toBe('s0123456789abcdef')
  // The catalogue's link, and one with the word added by hand: no "I am staying here".
  for (const search of ['', '?utm_source=whatsapp', '?nfc', '?qr=', '?nfc=&promo=LETO']) expect(stickerSecret(search), search).toBeNull()
})

test("the sticker's secret leaves the address, the rest stays", () => {
  expect(withoutSticker('https://day.day.kz/munar/knz82cx?nfc=s0123')).toBe('/munar/knz82cx')
  expect(withoutSticker('https://day.day.kz/munar/knz82cx?promo=LETO&qr=s0123#photos')).toBe('/munar/knz82cx?promo=LETO#photos')
})

test("the calendar opens on this week: the month's weeks that are all past are left out", () => {
  // October 2026 starts on a Thursday: 3 blanks, then the 1st.
  const october = monthCells(2026, 9)
  const shown = fromThisWeek(october, '2026-10-27')
  expect(shown[0]).toBe('2026-10-26')
  expect(shown.at(-1)).toBe('2026-10-31')
  // A month still ahead keeps every week, its leading blanks too.
  expect(fromThisWeek(monthCells(2026, 10), '2026-10-27')).toEqual(monthCells(2026, 10))
})

test('the company search hands the flat its dates and guests, and only ones a guest can pick', () => {
  const today = '2026-11-22'
  const until = '2027-03-21'
  expect(stayFromUrl('?in=2026-11-24&out=2026-11-26&guests=3', today, until)).toEqual({ checkIn: '2026-11-24', checkOut: '2026-11-26', guests: 3 })
  // Past, reversed, past the nights loaded, or not a date: no dates; the guests still count.
  for (const q of ['?in=2026-11-21&out=2026-11-23', '?in=2026-11-26&out=2026-11-24', '?in=2027-03-20&out=2027-03-22', '?in=24.11&out=26.11'])
    expect(stayFromUrl(`${q}&guests=2`, today, until)).toEqual({ checkIn: null, checkOut: null, guests: 2 })
  expect(stayFromUrl('?guests=0', today, until).guests).toBeNull()
  expect(stayFromUrl('?guests=2.5', today, until).guests).toBeNull()
  expect(stayFromUrl('', today, until)).toEqual({ checkIn: null, checkOut: null, guests: null })
})

test('the calendar days past the loaded nights are taken: none of them begins a stay of unknown price', () => {
  const nights = [
    { date: '2027-03-20', price: 20000, free: true },
    { date: '2027-03-21', price: 20000, free: false },
  ]
  // The calendar runs to Sunday 28 March; the nights stop on the 21st.
  const taken = takenDays(nights, '2027-03-28')
  expect([...taken].sort()).toEqual(['2027-03-21', '2027-03-22', '2027-03-23', '2027-03-24', '2027-03-25', '2027-03-26', '2027-03-27', '2027-03-28'])
  expect(taken.has('2027-03-20')).toBe(false)
  // A stay over an unloaded night is not free, so the page offers no booking for it.
  expect(stayQuote(nights, '2027-03-22', '2027-03-24').free).toBe(false)
})

test('a range of dates without formatRange is joined by a dash, not a crash', () => {
  const format = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' })
  // An in-app browser without formatRange: only format.
  const bare = { format: (d: Date) => format.format(d) } as unknown as Intl.DateTimeFormat
  const [from, to] = [new Date(2026, 11, 4), new Date(2026, 11, 6)]
  expect(dateRange(format, from, to)).toBe(format.formatRange(from, to))
  expect(dateRange(bare, from, to)).toBe(`${format.format(from)} – ${format.format(to)}`)
  // Safari's em dash becomes the en dash a range takes.
  const safari = { formatRange: () => '4—6 дек.' } as unknown as Intl.DateTimeFormat
  expect(dateRange(safari, from, to)).toBe('4–6 дек.')
})

test('the amenities most guests look for come first, a step-free entrance last', () => {
  const list = [
    { name: 'Вход без ступенек', category: 'accessibility' },
    { name: 'Фен', category: 'bathroom' },
    { name: 'Wi-Fi', category: 'comfort' },
    { name: 'Кухня', category: 'kitchen' },
    { name: 'Кондиционер', category: 'comfort' },
  ]
  expect(amenitiesFirst(list).map((a) => a.name)).toEqual(['Wi-Fi', 'Кондиционер', 'Кухня', 'Фен', 'Вход без ступенек'])
})

test('short house rules become items with their kind; prose stays one text', () => {
  expect(ruleItems('Не курить. Тишина после 23:00.')).toEqual([
    { text: 'Не курить', kind: 'smoke' },
    { text: 'Тишина после 23:00', kind: 'quiet' },
  ])
  expect(ruleItems('Без животных\nБез вечеринок\nОбувь у двери')?.map((r) => r.kind)).toEqual(['pets', 'party', 'other'])
  expect(ruleItems('Без обуви! Не курить; Тишина')?.map((r) => r.text)).toEqual(['Без обуви!', 'Не курить', 'Тишина'])
  // A host's own list in full sentences: what each line is about picks its icon.
  expect(ruleItems([
    'Заезжайте в любое время после 14:00, даже ночью',
    'Перед заездом попросим фото удостоверения или паспорта',
    'Отмена бесплатно, если до заезда больше 24 часов',
    'Тишина с 22:00 до 08:00, без вечеринок: рядом соседи',
    'До 18:00 — половина цены ночи, позже — цена ночи',
  ].join('\n'))?.map((r) => r.kind)).toEqual(['time', 'id', 'cancel', 'quiet', 'time'])
  // One rule, or a long story, is read as written.
  expect(ruleItems('Не курить.')).toBeNull()
  expect(ruleItems('Пожалуйста, берегите мебель и технику: за поломки, которые случились по вашей вине, придётся заплатить. Спасибо.')).toBeNull()
})

test("the catalogue's address holds the city and the stay, and nothing when neither is picked", () => {
  expect(catalogSearch(null, null)).toBe('')
  expect(catalogSearch('Алматы', null)).toBe(`?city=${encodeURIComponent('Алматы')}`)
  const query = catalogSearch('Алматы', { checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 3 })
  expect(new URLSearchParams(query).get('city')).toBe('Алматы')
  // The same names a flat's page reads: the stay goes on with the guest.
  expect(stayFromUrl(query, '2026-12-08', '2027-04-01')).toEqual({ checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 3 })
})

test("a promo code in the address is read trimmed, in the guest's own case, and none when empty", () => {
  expect(promoFromUrl('?promo=%20Leto%20&in=2026-12-20')).toBe('Leto')
  expect(promoFromUrl(`?promo=${encodeURIComponent('лето-10')}`)).toBe('лето-10')
  expect(promoFromUrl('?promo=%20%20')).toBeNull()
  expect(promoFromUrl('?in=2026-12-20')).toBeNull()
  expect(promoFromUrl(`?promo=${'A'.repeat(80)}`)).toBe('A'.repeat(64))
})

test('a promo code goes along on the next address, beside the search it has', () => {
  expect(withPromo('/munar', 'LETO')).toBe('/munar?promo=LETO')
  expect(withPromo('/munar/abc1234?in=2026-12-20&out=2026-12-22&guests=2', 'LETO')).toBe(
    '/munar/abc1234?in=2026-12-20&out=2026-12-22&guests=2&promo=LETO',
  )
  expect(withPromo('/almaty?promo=OLD', 'NEW')).toBe('/almaty?promo=NEW')
  expect(promoFromUrl(withPromo('/x', 'лето 10').slice(2))).toBe('лето 10')
  expect(withPromo('/munar', null)).toBe('/munar')
})

test('the mark "from the catalogue" goes along with a promo code, and only when it is on', () => {
  expect(withFromCatalog('/munar/abc1234', true)).toBe('/munar/abc1234?from=catalog')
  expect(withFromCatalog('/munar/abc1234', false)).toBe('/munar/abc1234')
  const both = withFromCatalog(withPromo('/munar/abc1234?in=2026-12-20&out=2026-12-22&guests=2', 'LETO'), true)
  expect(both).toBe('/munar/abc1234?in=2026-12-20&out=2026-12-22&guests=2&promo=LETO&from=catalog')
  const search = both.slice(both.indexOf('?'))
  expect([fromCatalogInUrl(search), promoFromUrl(search)]).toEqual([true, 'LETO'])
  // Adding a promo to an address that has the mark keeps it.
  expect(fromCatalogInUrl(withPromo('/x?from=catalog', 'LETO').slice(2))).toBe(true)
  expect(fromCatalogInUrl('?in=2026-12-20')).toBe(false)
  expect(fromCatalogInUrl('?from=other')).toBe(false)
})

test('the catalogue asks with the code in the address, except after «show all flats»', () => {
  expect(catalogPromoAsk('ZIMA', false)).toBe('ZIMA')
  expect(catalogPromoAsk('ZIMA', true)).toBeNull()
  expect(catalogPromoAsk(null, false)).toBeNull()
})

test('the catalogue card says a percent as a number and a sum as money', () => {
  expect(promoCardWords({ discount_percent: '10', discount_fixed: null }, 'ru')).toEqual({ key: 'promoPercent', vars: { percent: '10' } })
  expect(promoCardWords({ discount_percent: '12.50', discount_fixed: null }, 'ru').vars.percent).toBe('12,5')
  expect(promoCardWords({ discount_percent: null, discount_fixed: '5000.00' }, 'ru')).toEqual({ key: 'promoFixed', vars: { amount: '5 000 ₸' } })
})

test('the code\'s card stays in the whole catalogue and while a list loads, and goes when the code stopped working', () => {
  const zima = { code: 'ZIMA' }
  // The answer has the code: that one, whatever was seen before.
  expect(catalogCard(zima, null, false, true)).toBe(zima)
  // The whole catalogue's answer never has one: the last seen stays.
  expect(catalogCard(null, zima, true, true)).toBe(zima)
  // The list is loading again (new dates): the last seen stays.
  expect(catalogCard(undefined, zima, false, false)).toBe(zima)
  expect(catalogCard(null, zima, false, false)).toBe(zima)
  // The code view's own answer came without the code: it was switched off or used up since.
  expect(catalogCard(null, zima, false, true)).toBeNull()
  // Never a code: never a card.
  expect(catalogCard(null, null, false, true)).toBeNull()
})

test('the price of a night is the cheapest free one ahead, «from» when others cost more', () => {
  const night = (date: string, price: number, free = true) => ({ date, price, free })
  const flat = (nights: ReturnType<typeof night>[]) => ({ nights, prices: { night: 20000 } })
  // Every night ahead costs more than the base price: the base is not a price anyone can have.
  expect(nightPrice(flat([night('2026-12-30', 25000), night('2026-12-31', 50000)]))).toEqual({ price: 25000, from: true })
  expect(nightPrice(flat([night('2026-12-30', 20000), night('2026-12-31', 20000)]))).toEqual({ price: 20000, from: false })
  // A taken night is nobody's price; with none free, the base.
  expect(nightPrice(flat([night('2026-12-30', 15000, false), night('2026-12-31', 20000)]))).toEqual({ price: 20000, from: false })
  expect(nightPrice(flat([]))).toEqual({ price: 20000, from: false })
  expect(nightPrice({ nights: [], prices: { night: null } })).toBeNull()
})
