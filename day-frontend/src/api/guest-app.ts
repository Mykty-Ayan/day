/** The guests' app API (/guest-app). Its own client, never `apiClient`: that one signs in as
 *  staff on a 401 and carries a host's token. The guest's token lives for the tab only and is
 *  got again from Telegram's signed initData whenever it is missing or refused. */

import axios, { isAxiosError, type AxiosRequestConfig } from 'axios'
import apiClient from './client'
import { rememberAccountLanguage } from '../lib/guest-app'
import { getInitData } from '../lib/telegram'

const guestClient = axios.create({ baseURL: apiClient.defaults.baseURL, timeout: 20_000 })

const TOKEN_KEY = 'guest_token'

export interface GuestMe {
  name: string
  phone: string
  language: string
  /** null: the guest has not answered yet. */
  wants_news: boolean | null
}

export interface GuestStayItem {
  /** The /g/ page's code; null when the booking has none. */
  code: string | null
  title: string
  complex_name: string | null
  photo_url: string | null
  /** The host's local times, no zone. */
  check_in: string
  check_out: string
  rental_mode: string
  nights: number | null
  hours: number | null
  state: 'waiting_deposit' | 'confirmed' | 'paid' | 'past'
  pay_until: string | null
  total_price: number
  left_to_pay: number
  host: string
  host_slug: string | null
}

export interface GuestStays {
  current: GuestStayItem[]
  upcoming: GuestStayItem[]
  past: GuestStayItem[]
}

// Where the token waits when the browser keeps no storage.
let memoryToken: string | null = null

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function storeToken(token: string) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token)
  } catch {
    // Storage closed: the token lives for this page only, and the next load signs in again.
    memoryToken = token
  }
}

let signing: Promise<GuestMe> | null = null

/** Sign in from Telegram's initData. 404 `no_phone`: the guest has not shared their number yet.
 *  Calls made together share one sign-in. */
export function signIn(): Promise<GuestMe> {
  if (!signing) {
    signing = guestClient
      .post<{ token: string; me: GuestMe }>('/guest-app/session', { init_data: getInitData() })
      .then((res) => {
        storeToken(res.data.token)
        rememberAccountLanguage(res.data.me.language)
        return res.data.me
      })
      .finally(() => {
        signing = null
      })
  }
  return signing
}

/** A request with the guest's token. A 401 signs in once more and repeats the request once;
 *  a second 401 reaches the caller as the error it is. */
async function call<T>(config: AxiosRequestConfig): Promise<T> {
  if (!(readToken() ?? memoryToken)) await signIn()
  const send = () =>
    guestClient.request<T>({ ...config, headers: { Authorization: `Bearer ${readToken() ?? memoryToken}` } })
  try {
    return (await send()).data
  } catch (error) {
    if (!(isAxiosError(error) && error.response?.status === 401)) throw error
    await signIn()
    return (await send()).data
  }
}

// The language of the account goes to the pages that open before the app asks again (GuestFrame).
const keepLanguage = (me: GuestMe) => (rememberAccountLanguage(me.language), me)

export const getMe = () => call<GuestMe>({ method: 'GET', url: '/guest-app/me' }).then(keepLanguage)

export const updateMe = (patch: Partial<Pick<GuestMe, 'name' | 'language' | 'wants_news'>>) =>
  call<GuestMe>({ method: 'PATCH', url: '/guest-app/me', data: patch }).then(keepLanguage)

export const getBookings = () => call<GuestStays>({ method: 'GET', url: '/guest-app/bookings' })

/** The guest's personal code and discounts for friends who stayed, as the server counts them today. */
export interface GuestReferral {
  code: string
  /** The site with the code: it works without Telegram too. */
  link: string
  /** Every friend's stay that counts, those whose discount was spent or burned out too. */
  friends_came: number
  available: number
  /** What the next booking may take: 10 % a discount, two at most. */
  percent: number
  /** The last day of the discount that burns out first (yyyy-MM-dd); null without any. */
  burns_at: string | null
  /** Ten discounts in the last 365 days: the next friend brings none for now. */
  limit_reached: boolean
}

export const getReferral = () => call<GuestReferral>({ method: 'GET', url: '/guest-app/referral' })

/** The token the app holds now, for a request that only reads more when it has one (a quote); null before sign-in. */
export const guestToken = (): string | null => readToken() ?? memoryToken

/** The token a booking from a flat's page carries, so the server may give the booking page to the guest who typed
 *  their own number. Signs in again when the token is missing or refused (`call` does); null when that fails too:
 *  the booking then goes without it, and the host sends the link. Only for the guests' app: callers ask there. */
export async function bookingToken(): Promise<string | null> {
  try {
    await getMe()
    return readToken() ?? memoryToken
  } catch {
    return null
  }
}

/** The guests' bot's @name without "@"; null while the bot is off. Open to anyone. */
export async function getGuestBot(): Promise<string | null> {
  const res = await guestClient.get<{ guest_bot: string | null }>('/public/config')
  return res.data.guest_bot
}
