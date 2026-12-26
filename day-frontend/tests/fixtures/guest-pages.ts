/** The guest pages with no server: made-up answers with the longest words real ones hold (Day's own
 *  amenity list, a full address, a long name), for a look at them on a narrow phone in each language. */

import type { Page } from '@playwright/test'

export const GUEST_CODE = 'abcdefghjkmnpqrs'
const now = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Almaty' })
export const dayFrom = (days: number) => {
  const d = new Date(`${now()}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const PHOTO = 'https://example.com/flat.jpg'
// The longest names of Day's own list (alembic 030), then the everyday ones the page shows first.
const AMENITIES = [
  'Wi-Fi', 'Кондиционер', 'Затемняющие шторы', 'Лифт', 'Отопление', 'Постельное бельё', 'Самостоятельное заселение', 'Микроволновая печь',
  'Посуда и столовые приборы', 'Холодильник', 'Огнетушитель', 'Долгосрочное проживание', 'Дополнительные подушки и одеяла',
  'Камеры видеонаблюдения снаружи', 'Датчик угарного газа', 'Бесплатная парковка на улице', 'Трансфер из аэропорта',
]
const NEARBY = [
  { name: 'Кофейня Keruen', minutes: 2, by: 'walk' },
  { name: 'Железнодорожный вокзал Алматы-2', minutes: 115, by: 'car' },
]
const COMPANY = { slug: 'altyn', title: 'Алтын Хоум Апартментс Алматы', logo_url: null, accent_color: '#047857', whatsapp: '77001234567' }
const FLAT = { complex_name: 'ЖК «Экспо Бульвар Премиум»', rooms: 3, max_guests: 12, area_total: 128.5 }
const RULES = 'Заезжайте в любое время после 14:00, даже ночью\nПеред заездом попросим фото удостоверения или паспорта\nКурить, в том числе вейп и кальян, — только на улице\nТишина с 22:00 до 08:00'

export const stayAnswer = () => ({
  code: 'ab12cd3', name: 'Четырёхкомнатная с панорамными окнами у Ботанического сада', description: 'Просторная квартира для семьи. '.repeat(14),
  type: 'apartment', rental_mode: 'daily', beds: 5, bathrooms: 2, floor: 24, floors_total: 25, ...FLAT,
  check_in_hour: 14, check_out_hour: 12, check_in_method: 'keypad', house_rules: RULES, parking: 'подземный паркинг ЖК, 1 200 ₸ в сутки',
  nearby: NEARBY, min_nights: 2, photos: [PHOTO, `${PHOTO}?2`, `${PHOTO}?3`],
  amenities: AMENITIES.map((name) => ({ name, category: 'general' })),
  prices: { night: 1250000, base_guests: 4, extra_guest: 25000, weekend_nights: [], deposit: 100000, hour_deposit: null },
  nights: Array.from({ length: 60 }, (_, n) => ({ date: dayFrom(n), free: n !== 1, price: 1250000 })),
  company: COMPANY,
})

const tile = (n: number) => ({
  ...FLAT, code: `ab12cd${n}`, name: 'Четырёхкомнатная с панорамными окнами у Ботанического сада', photo: PHOTO, night_price: 1250000, deposit: 100000,
  free_from: dayFrom(n), photos: 24, stay_free: null, stay_total: null,
})
const ANSWERS = {
  price_from: 18000, cities: ['Алматы'], complexes: ['Экспо Бульвар Премиум'], check_in_hour: 14, check_out_hour: 12, self_check_in: true,
  deposit_from: 10000, deposit_same: false, address_after: 'deposit', parking: 'на территории ЖК, 1 200 ₸ в сутки',
}
const companyAnswer = () => ({
  ...COMPANY, tagline: 'Квартиры у Ботанического сада для двоих и для большой семьи', about: 'После каждого гостя убираем и меняем бельё.', cover_url: null,
  instagram: 'altyn.home.apartments.almaty', rules: ['Заселяетесь сами, по коду', 'Документы для отчётности'], flats: [tile(0), tile(3)], today: now(), answers: ANSWERS,
})
const catalogAnswer = () => ({
  cities: [{ name: 'Алматы', flats: 2 }, { name: 'Усть-Каменогорск', flats: 1 }],
  flats: [0, 3].map((n) => ({ ...tile(n), city: 'Усть-Каменогорск', company: { slug: COMPANY.slug, title: COMPANY.title } })),
  today: now(), answers: ANSWERS, complexes: [{ city: 'almaty', slug: 'zhk', name: 'Экспо Бульвар Премиум', flats: 12 }],
})
const offerAnswer = () => ({
  code: 'offercode', guest: 'Александра-Виктория', phone: '+7 (701) *** ** 78', check_in: dayFrom(3), check_out: dayFrom(17), nights: 14, guests: 12,
  flats: [{ ...tile(1), floor: 24, total: 17500000, free: true }, { ...tile(2), floor: 2, total: 17500000, free: false }], booking: null, company: COMPANY,
})
const SERVICES = [
  { id: 's1', name: 'Оформление к годовщине', description: 'Лепестки роз, свечи и шары к вашему приезду', photo_url: null, price: 125000, per_night: false, nights: 1, total: 125000, available: true, reason: null },
  { id: 's2', name: 'Проектор', description: null, photo_url: null, price: 5000, per_night: true, nights: 14, total: 70000, available: false, reason: 'too_late' },
]
const MENU = [
  { id: 'm1', name: 'Безалкогольный виноградный напиток', category: 'Напитки', description: '0,75 л', photo_url: null, price: 12500, max_quantity: 5 },
  { id: 'm2', name: 'Вода', category: 'Напитки', description: null, photo_url: null, price: 500, max_quantity: 1 },
]

/** A guest's booking page. `days`: how far the check-in is; 0 is today, below it the guest is in already. */
export const panelAnswer = (days = 0, over: Record<string, unknown> = {}) => ({
  closed: false, today: now(), address_open: true, company: COMPANY, guest_name: 'Александра-Виктория Константинопольская',
  booking: { status: days < 0 ? 'checked_in' : 'confirmed', rental_mode: 'daily', check_in: `${dayFrom(days)}T14:00:00`, check_out: `${dayFrom(days + 3)}T12:00:00`, adults: 4, total: 3750000, paid: 3750000, remaining: 0, free_until: dayFrom(days + 9) },
  deposit: { amount: 100000, status: 'paid', held: 0 },
  flat: {
    name: 'Четырёхкомнатная с панорамными окнами', code: 'ab12cd3', photo_url: PHOTO, address: 'Усть-Каменогорск, проспект Нурсултана Назарбаева 210/4, ЖК «Экспо Бульвар Премиум»',
    latitude: 49.95, longitude: 82.61, map_url: 'https://2gis.kz/almaty/geo/70000001000000001/76.900000,43.250000', complex_name: FLAT.complex_name, floor: 24,
    check_in_hour: 14, check_out_hour: 12, house_rules: RULES, parking: 'подземный паркинг ЖК, 1 200 ₸ в сутки', check_out_instructions: 'Выключите свет\nЗакройте окна', nearby: NEARBY,
  },
  access: {
    instructions: 'Приложите ладонь к замку и наберите код', wifi_name: 'AltynHome_Apartments_5G', wifi_password: 'made-up-long-password', facts: ['Электрощиток справа от входа'], door_code: '12345678',
    entrance: '12', block: '3', apartment_number: '1284', door: [{ url: 'https://example.com/lock.mp4', kind: 'video', caption: 'Как открыть замок' }], howto: [{ url: PHOTO, kind: 'photo', caption: 'Кондиционер: пульт в тумбочке' }],
  },
  path: [
    { url: 'https://example.com/road.mp4', kind: 'video', caption: 'От светофора до таблички 210/4 на углу дома' },
    { url: PHOTO, kind: 'photo', caption: 'Калитка во двор' },
  ],
  late_check_out: { until_hour: 15, price: 125000 }, lead_hours: 24, menu: days < 0 ? MENU : null, minibar: days < 0 ? { billings: ['invoice', 'booking'], opens: null, closes: null, open_now: true } : null, services: SERVICES,
  orders: [{ number: 1284, kind: 'goods', status: 'awaiting_payment', billing: 'invoice', payment_status: null, invoiced: true, total: 125000, lines: ['Безалкогольный виноградный напиток × 5'] }],
  ...over,
})

/** Every public answer a guest page asks for, made up; `panel` is the booking page's. */
export async function stubGuestPages(page: Page, opts: { language?: string; panel?: object } = {}) {
  await page.addInitScript((language) => localStorage.setItem('guest-language', language), opts.language ?? 'ru')
  await page.route('https://example.com/*.jpg*', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#4a7c59"/></svg>' }),
  )
  await page.route('**/api/v1/public/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path.includes('/guest/')) return json(opts.panel ?? panelAnswer())
    if (path.endsWith('/catalog')) return json(catalogAnswer())
    if (path.includes('/companies/')) return json(companyAnswer())
    if (path.includes('/offers/')) return json(offerAnswer())
    if (path.endsWith('/guides')) return json([{ slug: 'bez-moshennikov', title: 'Как снять квартиру посуточно в Алматы и не попасть на мошенников' }])
    if (path.endsWith('/config')) return json({ guest_bot: 'day_guest_bot' })
    if (path.endsWith('/services')) return json(SERVICES)
    if (path.endsWith('/quote')) return json({ nights: 3, total: 3750000, extra_guests: 0, discount: 0 })
    if (path.includes('/stays/')) return json(stayAnswer())
    return route.fulfill({ status: 404, json: { detail: 'Not found' } })
  })
}
