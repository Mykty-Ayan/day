/** The guest pages' API: no sign-in, so a plain client, without the operator's
 *  token or its refresh — a guest has neither, and the page must not send one. */

import axios from 'axios'
import apiClient from './client'
import type { PublicNight } from '../lib/public-stay'
import type { NearbyPlace } from '../types/property'

const publicClient = axios.create({ baseURL: apiClient.defaults.baseURL, timeout: 20_000 })

export interface PublicStay {
  code: string
  name: string
  description: string | null
  type: string
  rental_mode: 'daily' | 'hourly' | 'both'
  rooms: number | null
  beds: number | null
  bathrooms: number | null
  max_guests: number | null
  area_total: number | null
  floor: number | null
  floors_total: number | null
  complex_name: string | null
  check_in_hour: number | null
  check_out_hour: number | null
  check_in_method: string | null
  house_rules: string | null
  /** Where a guest leaves the car, in the owner's words. */
  parking?: string | null
  /** Shops, a park, the airport and how far: the place without the address. */
  nearby?: NearbyPlace[]
  min_nights: number | null
  photos: string[]
  amenities: { name: string; category: string }[]
  prices: {
    /** Nights only: hours are sold by the host and the CRM's personal links. */
    night: number | null
    /** How many guests the night's price is for, and what each one over it adds a night; none where all pay the same. */
    base_guests?: number | null
    extra_guest?: number | null
    /** The nights the weekend prices are for, Monday 0 (Friday 4, Saturday 5, Sunday 6). */
    weekend_nights?: number[]
    deposit: number | null
    /** For a personal link by the hour (/o/), which shows the flat's hourly deposit. */
    hour_deposit: number | null
  }
  nights: PublicNight[]
  /** The company, once it has set up its site: the page links to it and books. */
  company?: { slug: string; title: string; logo_url: string | null; accent_color: string | null; whatsapp: string | null } | null
  /** The page's title for a search, in Russian. */
  search_title?: string | null
}

export async function getPublicStay(code: string, dateFrom: string, dateTo: string): Promise<PublicStay> {
  const res = await publicClient.get(`/public/stays/${encodeURIComponent(code)}`, {
    params: { date_from: dateFrom, date_to: dateTo },
  })
  return res.data
}

export interface PublicOfferFlat {
  /** The flat's own page: /<its company's site>/<code>. */
  code: string
  name: string
  complex_name: string | null
  rooms: number | null
  max_guests: number | null
  area_total: number | null
  floor: number | null
  photo: string | null
  /** The stay for the link's dates and guests, as a booking counts it; null when the flat has no price. */
  total: number | null
  free: boolean
  /** The deposit a booking from the link asks; null when the flat has none. */
  deposit?: number | null
}

/** The link's booking: which flat, until when the dates are held, the deposit to
 *  pay and the masked number the Kaspi invoice goes to. */
export interface PublicOfferBooking {
  /** The guest's own booking page, /g/<code>: only right after booking. */
  guest_code?: string | null
  flat: string
  /** pending: waiting for the deposit; confirmed: the dates are the guest's. */
  status: 'pending' | 'confirmed' | 'checked_in' | 'checked_out' | 'completed'
  expires_at: string | null
  deposit: number | null
  phone: string
  guests: number
  /** What the nights cost, paid before check-in. */
  total: number | null
}

/** A guest's personal link: the first name, a masked phone and the flats for the guest's dates. */
export interface PublicOffer {
  code: string
  guest: string | null
  phone: string
  check_in: string
  check_out: string
  nights: number
  /** hourly: the stay runs from starts_at to ends_at (the company's local time) on check_in's day. */
  rental_mode?: 'daily' | 'hourly'
  starts_at?: string | null
  ends_at?: string | null
  hours?: number | null
  guests: number
  flats: PublicOfferFlat[]
  booking: PublicOfferBooking | null
  /** Who sent the link, once the company has set up its site. */
  company?: { slug: string; title: string; logo_url: string | null } | null
}

export async function getPublicOffer(code: string): Promise<PublicOffer> {
  const res = await publicClient.get(`/public/offers/${encodeURIComponent(code)}`)
  return res.data
}

/** Book one flat of the link: name and phone only when they are not the link's. */
export async function bookFromOffer(
  code: string,
  body: { flat: string; guests: number; name?: string; phone?: string },
): Promise<PublicOfferBooking> {
  const res = await publicClient.post(`/public/offers/${encodeURIComponent(code)}/book`, body)
  return res.data
}

/** A company's page for guests (/<slug>): who it is, how to reach it, its rules and flats. */
export interface PublicCompanyFlat {
  /** The flat's own page: /<its company's site>/<code>. */
  code: string
  name: string
  complex_name: string | null
  rooms: number | null
  max_guests: number | null
  area_total: number | null
  photo: string | null
  night_price: number | null
  /** The first free night from today (60 days at most); null when taken all that time or let by the hour. */
  free_from?: string | null
  /** How many photos the flat's page has. */
  photos?: number
  /** Only for a search by dates: free for all the nights, and what they cost together. */
  stay_free?: boolean | null
  stay_total?: number | null
}

/** What guests ask before booking: one answer for every flat the page lists, null where they differ. */
export interface PublicStayAnswers {
  price_from: number | null
  cities: string[]
  complexes: string[]
  check_in_hour: number | null
  check_out_hour: number | null
  self_check_in: boolean
  deposit_from: number | null
  deposit_same: boolean
  address_after: 'deposit' | 'confirm' | null
  parking: string | null
}

export interface PublicCompany {
  slug: string
  title: string
  /** The big line on top; the title then sits by the logo. */
  tagline?: string | null
  about: string | null
  logo_url: string | null
  cover_url: string | null
  accent_color: string | null
  /** Digits for wa.me. */
  whatsapp: string | null
  instagram: string | null
  rules: string[]
  flats: PublicCompanyFlat[]
  /** The company's own day: a flat free from it is free tonight. */
  today?: string | null
  /** The page's title for a search, in Russian. */
  search_title?: string | null
  answers?: PublicStayAnswers | null
}

export async function getPublicCompany(
  slug: string,
  dates?: { checkIn: string; checkOut: string; guests: number },
): Promise<PublicCompany> {
  const res = await publicClient.get(`/public/companies/${encodeURIComponent(slug)}`, {
    params: dates ? { check_in: dates.checkIn, check_out: dates.checkOut, guests: dates.guests } : undefined,
  })
  return res.data
}

/** Day's common catalogue (/catalog): the flats of every company whose owner said yes. */
export interface PublicCatalogFlat extends PublicCompanyFlat {
  city: string
  /** Whose flat it is: the company's name and its site, /<slug>. */
  company: { slug: string; title: string }
}

export interface PublicCatalog {
  /** The cities the catalogue has flats in, the ones with more flats first. */
  cities: { name: string; flats: number }[]
  flats: PublicCatalogFlat[]
  /** Day's day: the first date a guest may search from. */
  today: string
  /** Set when the asked `promo` is a Day code a booking can still use: the flats are then the participants'.
   *  Exactly one of the two discounts is set; both are decimal strings. */
  promo?: { code: string; discount_percent: string | null; discount_fixed: string | null } | null
  /** Of the flats of the city asked for, whatever the dates. */
  answers?: PublicStayAnswers | null
  /** The residential complexes with a page of their own, /<city>/<slug>, except the one this page is of. */
  complexes?: { city: string; slug: string; name: string; flats: number }[]
  /** What Day tells of the complex asked for, in the language asked for. */
  complex?: { name: string; about: string[]; nearby: NearbyPlace[] } | null
  /** What Day tells on its first page or a city's, in the language asked for; none on a complex's page. */
  notes?: { title: string; items: { heading: string; text: string[]; link?: { name: string; url: string } | null }[] } | null
}

/** The languages Day's own texts for guests are written in, by their codes in an address. */
export type PageLanguage = 'ru' | 'kk' | 'en'

/** Day's own text for a guest reading in `locale`: English for any language it is not written in. */
export const pageLanguage = (locale: string): PageLanguage =>
  locale.startsWith('ru') ? 'ru' : locale.startsWith('kk') ? 'kk' : 'en'

/** The catalogue's flats of a city, or of all; with dates, only the flats free for them.
 *  With `promo` (a Day code the guest typed), only the flats of the hosts that take part.
 *  With `complex` (its slug), only the flats in it. What Day tells on the page comes in `lang`. */
export async function getPublicCatalog(
  city: string | null,
  dates: { checkIn: string; checkOut: string; guests: number } | null,
  promo: string | null,
  complex: string | null,
  lang: PageLanguage,
): Promise<PublicCatalog> {
  const res = await publicClient.get('/public/catalog', {
    params: {
      ...(city ? { city } : {}),
      ...(promo ? { promo } : {}),
      ...(complex ? { complex } : {}),
      lang,
      ...(dates ? { check_in: dates.checkIn, check_out: dates.checkOut, guests: dates.guests } : {}),
    },
  })
  return res.data
}

/** Day's article for guests, /guide/<slug>. */
export interface PublicGuide {
  slug: string
  title: string
  /** yyyy-MM-dd */
  published: string
  lead: string
  sections: { heading: string; text: string[]; points: string[] }[]
  source: { name: string; url: string } | null
}

export async function getPublicGuides(lang: PageLanguage): Promise<Pick<PublicGuide, 'slug' | 'title'>[]> {
  return (await publicClient.get('/public/guides', { params: { lang } })).data
}

export async function getPublicGuide(slug: string, lang: PageLanguage): Promise<PublicGuide> {
  return (await publicClient.get(`/public/guides/${encodeURIComponent(slug)}`, { params: { lang } })).data
}

/** What a stay by the night costs for these guests, as the booking will count it. */
export interface StayQuote {
  nights: number
  total: number
  extra_guests: number
  discount: number
  /** The promo code asked for, as the host stored it, when it is in the total. */
  promo_code?: string | null
  /** "friend": a guest's personal code, for a first booking in Day only; the quote knows no number,
   *  the booking checks it. */
  promo_kind?: 'promo' | 'day' | 'friend' | 'reward' | null
  /** What the code took; inside `discount`, which then equals it. */
  promo_discount?: number
  /** Why the code took nothing; the total is then without it. */
  promo_refusal?: PromoRefusal | null
  /** With "min_nights": the nights the code needs. */
  promo_min_nights?: number | null
  /** Only for a guest signed in to the app: the discounts for friends they have, null at a host that does not
   *  accept invited guests, and how many the price took (asked with `rewards`). */
  rewards_available?: number | null
  rewards_used?: number
}

/** Why a promo code is not in the price. A code used up and a code this phone has used both read
 *  "unavailable": an anonymous form must not learn that a number has booked before. */
export type PromoRefusal = 'unknown' | 'expired' | 'unavailable' | 'min_nights' | 'dates' | 'long_stay'

export async function getStayQuote(
  code: string,
  checkIn: string,
  checkOut: string,
  guests: number,
  promo: string | null = null,
  /** A guest's token from the app: the quote then tells the discounts for friends, and takes them when `rewards`. */
  guest: { token: string | null; rewards: boolean } | null = null,
): Promise<StayQuote> {
  const res = await publicClient.get(`/public/stays/${encodeURIComponent(code)}/quote`, {
    params: { check_in: checkIn, check_out: checkOut, guests, ...(promo ? { promo } : {}), ...(guest?.rewards ? { rewards: true } : {}) },
    ...(guest?.token ? { headers: { Authorization: `Bearer ${guest.token}` } } : {}),
  })
  return res.data
}

/** The company's services for such a stay, before booking: the whole for these dates and whether it can be had. */
export async function getStayServices(code: string, checkIn: string, checkOut: string): Promise<GuestServiceOffer[]> {
  const res = await publicClient.get(`/public/stays/${encodeURIComponent(code)}/services`, {
    params: { check_in: checkIn, check_out: checkOut },
  })
  return res.data
}

/** Book the flat from its own page: the nights are held for 30 minutes. A promo code that
 *  cannot be taken answers 422 with detail `{ code: "promo_refused", reason, min_nights }`.
 *  `services` become one order on the booking; one that cannot be had answers 409 with detail
 *  `{ code: "service_unavailable", reason, product_id }`, and nothing is booked. */
export async function bookStay(
  code: string,
  body: {
    check_in: string
    check_out: string
    guests: number
    name: string
    phone: string
    promo?: string | null
    /** The guest came from Day's catalogue: the booking is marked so. */
    from_catalog?: boolean
    services?: string[]
    /** Spend the signed-in guest's discount for friends: refused with 422, never booked without it. */
    use_rewards?: boolean
  },
  /** A guest's token from the guests' app: the answer then carries the booking page for the guest's own number. */
  token?: string | null,
): Promise<PublicOfferBooking> {
  const res = await publicClient.post(
    `/public/stays/${encodeURIComponent(code)}/book`,
    { rental_mode: 'daily', ...body },
    token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  )
  return res.data
}

/** A guest's own page for their booking (/g/<code>). */
/** A check-in photo or video on the guest's booking page. */
export type GuestMedia = { url: string; caption: string | null; kind?: 'photo' | 'video' }

export interface GuestPanel {
  closed: boolean
  /** False until something is paid or the host confirms: the address, floor and map are left out. */
  address_open?: boolean
  /** The company's own day, YYYY-MM-DD: which buttons fit the stay. */
  today: string
  /** The company's wall clock at the answer, no zone: the countdown runs on it. */
  now?: string | null
  company: { slug: string; title: string; logo_url: string | null; accent_color: string | null; whatsapp: string | null } | null
  guest_name: string | null
  booking: {
    status: string
    rental_mode: string
    check_in: string
    check_out: string
    adults: number
    total: number
    paid: number
    /** Minibar orders owed with the stay, by the server's one rule; part of remaining. */
    orders_due?: number
    remaining: number
    /** The day the next guest arrives after this stay; null when nobody is in sight. */
    free_until?: string | null
    /** The company's wall clock an unpaid hold lets the dates go; null for any other stay. */
    hold_until?: string | null
  } | null
  /** The stay's deposit: the amount and what became of it, never the owner's reason. */
  deposit?: {
    amount: number
    status: 'pending' | 'paid' | 'returned' | 'held' | 'partially_held'
    held: number
    /** What was kept, line by line, with the photos of it (links that expire). */
    deductions?: { amount: number; reason: string; photos: string[] }[]
  } | null
  flat: {
    name: string
    /** The flat's own page: /<its company's site>/<code>. */
    code?: string | null
    /** The listing's cover; null when the flat has no public photo. */
    photo_url?: string | null
    address: string | null
    latitude: number | null
    longitude: number | null
    map_url: string | null
    complex_name?: string | null
    floor?: number | null
    check_in_hour: number | null
    check_out_hour: number | null
    house_rules: string | null
    /** Where a guest leaves the car, in the owner's words. */
    parking?: string | null
    check_out_instructions: string | null
    nearby?: NearbyPlace[]
  } | null
  /** Only for a confirmed or checked-in stay paid in full: the server decides. */
  access: {
    instructions: string | null
    wifi_name: string | null
    wifi_password: string | null
    facts: string[]
    /** Beside the door code: how the lock opens. */
    door?: GuestMedia[]
    /** This stay's own code for the door, set by the host; here and nowhere before payment. */
    door_code?: string | null
    /** How to use the things in the flat: the air conditioner, the stove. */
    howto?: GuestMedia[]
    entrance?: string | null
    block?: string | null
    apartment_number?: string | null
  } | null
  /** The path to the door: the flat's check-in photos and videos with the owner's words, in order.
   *  From the same hour as access, without the full payment. */
  path?: GuestMedia[]
  /** A later check-out the flat sells, while nobody comes that day; the button only asks without it. */
  late_check_out?: { until_hour: number; price: number | null } | null
  /** Hours before check-in the way in opens, once the stay is paid. */
  lead_hours: number
  /** The minibar during the stay; null outside it. */
  menu: MenuItem[] | null
  /** With the menu: the ways the company takes and its hours. */
  minibar?: {
    billings: GuestBilling[]
    /** "HH:MM:SS", local; both null: round the clock. */
    opens: string | null
    closes: string | null
    open_now: boolean
  } | null
  /** The company's services while this booking may order them; null otherwise. */
  services?: GuestServiceOffer[] | null
  /** This booking's own orders, newest first. */
  orders?: GuestPanelOrder[]
}

/** A service as this stay may order it: once or by the night, and the whole for the stay. */
export interface GuestServiceOffer {
  id: string
  name: string
  description: string | null
  photo_url: string | null
  price: number
  per_night: boolean
  /** The nights it covers; 1 for a service once. */
  nights: number
  total: number
  available: boolean
  /** Why not: too late to order, taken on these dates, or this booking has it. */
  reason: 'too_late' | 'taken' | 'ordered' | null
}

/** invoice: a Kaspi invoice before delivery; booking: added to the booking's bill. */
export type GuestBilling = 'invoice' | 'booking'

export interface GuestPanelOrder {
  number: number
  /** goods: the minibar's; service: decorating, a projector. */
  kind?: 'goods' | 'service'
  status: 'new' | 'awaiting_payment' | 'accepted' | 'delivered' | 'cancelled'
  billing: GuestBilling
  payment_status: 'paid' | 'on_booking' | null
  /** The host sent the Kaspi invoice. */
  invoiced: boolean
  total: number
  lines: string[]
}

export interface MenuItem {
  id: string
  name: string
  category: string
  description: string | null
  photo_url: string | null
  price: number
  /** What may go in the cart: what is left, at most 20. */
  max_quantity: number
}

export interface PlacedOrder {
  number: number
  total: number
  /** wa.me with the order's text; null when the host gave no WhatsApp number. */
  whatsapp_url: string | null
}

/** The guest calls off their own order while it is new or awaiting the invoice's payment. */
export async function cancelOwnOrder(code: string, number: number): Promise<void> {
  await publicClient.post(`/public/guest/${encodeURIComponent(code)}/orders/${number}/cancel`)
}

export async function placeGuestOrder(
  code: string,
  items: { product_id: string; quantity: number }[],
  note: string | null,
  language: 'ru' | 'kz' | 'en',
  billing?: GuestBilling,
): Promise<PlacedOrder> {
  const res = await publicClient.post<PlacedOrder>(`/public/guest/${encodeURIComponent(code)}/orders`, {
    items,
    note,
    language,
    billing,
  })
  return res.data
}

export async function getGuestPanel(code: string): Promise<GuestPanel> {
  return (await publicClient.get<GuestPanel>(`/public/guest/${encodeURIComponent(code)}`)).data
}

/** «I have left»: the host is told and the flat gets a cleaning task. */
export async function markGuestLeft(code: string): Promise<void> {
  await publicClient.post(`/public/guest/${encodeURIComponent(code)}/checked-out`, null, { timeout: 8_000 })
}

/** Whether anyone stays in the flat now, for its page opened from a tag or a QR code
 *  in the flat, by the sticker's secret (nobody does without it); mine: the booking code
 *  this device remembers is one of them. */
export interface StayHere {
  staying: boolean
  /** The stay has a phone to check the digits against; if not, the guest asks the host. */
  by_phone: boolean
  mine: boolean
  /** The phones of the stays going on now, last 4 digits hidden: "+7 (702) 377 ****". */
  hints: string[]
}

export async function getStayHere(code: string, sticker: string, mine: string | null): Promise<StayHere> {
  const res = await publicClient.get(`/public/stays/${encodeURIComponent(code)}/here`, {
    params: { key: sticker, mine },
  })
  return res.data
}

/** The last 4 digits of the guest's phone open their own page: /g/<guest_code>. */
export async function unlockStay(code: string, sticker: string, digits: string): Promise<{ guest_code: string }> {
  const res = await publicClient.post(`/public/stays/${encodeURIComponent(code)}/here`, { digits, key: sticker })
  return res.data
}
