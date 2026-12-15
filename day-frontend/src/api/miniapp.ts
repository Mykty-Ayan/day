import apiClient from './client'
import type { TokenResponse } from './auth'
import type { BookingSource, RentalMode } from '../types/booking'

export interface AvailableProperty {
  property_id: string
  name: string
  internal_name: string
  rental_mode: RentalMode
  rooms: number | null
  beds: number | null
  max_guests: number | null
  bathrooms: number | null
  total_price: number | null
  /** Set when the unit is free but has no pricing configured. */
  price_error: string | null
  /** By the hour: the tariff that priced the stay, and why it is not the hours asked. */
  tariff?: '3h' | '6h' | 'night' | 'day' | null
  tariff_reason?: 'rounded_up' | 'late' | 'longer' | null
  /** The stay as this flat books it, with its own check-in and check-out hours. */
  check_in?: string | null
  check_out?: string | null
  /** Its place as the company ordered the flats; null: by its name. */
  position?: number | null
  /** The flat's deposit for a stay of the asked mode; 0 when none is set. */
  deposit?: number
}

/** A flat of the asked mode taken then, and when the last stay or closed nights over it end. */
export interface BusyProperty {
  property_id: string
  name: string
  internal_name: string
  position?: number | null
  busy_until: string
}

export interface Availability {
  check_in: string
  check_out: string
  rental_mode: RentalMode
  items: AvailableProperty[]
  /** Only when asked with withBusy. */
  busy?: BusyProperty[]
}

/** Exchange the signed Telegram blob for ordinary API tokens. */
export async function telegramMiniAppLogin(initData: string): Promise<TokenResponse> {
  const res = await apiClient.post<TokenResponse>('/auth/telegram-miniapp', {
    init_data: initData,
  })
  return res.data
}

/** The party the Mini App quotes and books for: free flats are looked up for
 *  the same number, so a flat too small for it is not offered. */
export const MINIAPP_ADULTS = 2

export async function getAvailability(
  checkIn: string,
  checkOut: string,
  options: {
    adults?: number
    children?: number
    rentalMode?: RentalMode
    withRuleBreaches?: boolean
    /** Also the flats taken then, with when they free. */
    withBusy?: boolean
    /** Where the stay comes from: that platform's own closed nights do not hide a flat. */
    source?: BookingSource
  } = {},
): Promise<Availability> {
  const res = await apiClient.get<Availability>('/bookings/availability', {
    params: {
      check_in: checkIn,
      check_out: checkOut,
      adults_count: options.adults ?? MINIAPP_ADULTS,
      children_count: options.children ?? 0,
      ...(options.source ? { source: options.source } : {}),
      rental_mode: options.rentalMode ?? 'daily',
      // Selling, the operator may book against a flat's rule by confirming and sees such
      // flats too; an offer to a guest lists only what Day would book.
      include_rule_breaches: options.withRuleBreaches ?? false,
      ...(options.withBusy ? { include_busy: true } : {}),
    },
  })
  return res.data
}

/** A warning from colleagues' groups about this number, for the operator only. */
export async function checkBlacklist(phone: string): Promise<{ warned: boolean; message: string }> {
  const res = await apiClient.get('/blacklist/check', { params: { phone } })
  return res.data
}
