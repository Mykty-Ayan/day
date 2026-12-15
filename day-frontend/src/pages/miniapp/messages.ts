/**
 * The two texts the operator sends a guest.
 *
 * Kept free of React so they can be read, diffed and tested on their own —
 * these strings go to a paying customer, and a stray "undefined" in one of them
 * is the kind of thing a screenshot never forgives.
 */

import type { Booking } from '../../types/booking'
import type { CheckInMethod, PropertyFact } from '../../types/property'
import { formatDay, formatTime } from './format'

export type Translate = (key: string, options?: Record<string, unknown>) => string

/** The subset of a property the guest texts need. */
export interface PropertyBrief {
  address_full?: string | null
  block?: string | null
  floor?: number | null
  apartment_number?: string | null
  wifi_name?: string | null
  wifi_password?: string | null
  check_in_instructions?: string | null
  check_in_method?: CheckInMethod | null
  /** Only "guest" facts go into this text; "public" ones are for offers. */
  facts?: Pick<PropertyFact, 'text' | 'audience'>[]
}

/** Russian abbreviates months to "авг.", so a template that ends in a period of
 *  its own produces "30 авг..". Collapse the pair rather than dropping the
 *  period from the template, which would leave English mid-sentence. */
function sentence(text: string): string {
  return text.replace(/\.\.$/, '.')
}

export function buildCheckInMessage(
  booking: Booking,
  property: PropertyBrief | undefined,
  language: string,
  t: Translate,
  /** The booking and the flat were just read from the server. */
  statusFresh = true,
): string {
  const lines: string[] = []
  // The Wi-Fi password and the guest-only notes (the lockbox code) go only to a
  // confirmed stay, and only from a fresh read: a cached "confirmed" may be a
  // booking the CRM has since cancelled, a cached flat an old password.
  const confirmed = statusFresh && (booking.status === 'confirmed' || booking.status === 'checked_in')

  // A booking taken over the phone often has no name yet, and greeting nobody
  // reads as ", добро пожаловать!".
  const guestName = booking.guest_name?.trim()
  if (guestName) lines.push(t('miniapp.booking.messageHead', { name: guestName }).trim())

  const address = [
    property?.address_full,
    property?.block ? t('miniapp.booking.block', { value: property.block }) : null,
    property?.apartment_number
      ? t('miniapp.booking.flat', { value: property.apartment_number })
      : null,
    property?.floor ? t('miniapp.booking.floor', { value: property.floor }) : null,
  ]
    .filter(Boolean)
    .join(', ')

  if (address) lines.push('', address)

  if (property?.wifi_name) {
    const password = confirmed && property.wifi_password ? ` / ${property.wifi_password}` : ''
    lines.push('', `Wi-Fi: ${property.wifi_name}${password}`)
  }

  lines.push(
    '',
    sentence(
      t('miniapp.booking.messageDates', {
        // The flat's own hours are on the booking; the guest needs them more than the day.
        from: `${formatDay(booking.check_in, language)} ${formatTime(booking.check_in, language)}`,
        to: `${formatDay(booking.check_out, language)} ${formatTime(booking.check_out, language)}`,
      }),
    ),
  )

  // "Other" tells the guest nothing; the instructions below say the rest.
  if (property?.check_in_method && property.check_in_method !== 'other') {
    lines.push('', t('miniapp.booking.howIn', { method: t(`properties.checkInMethod.${property.check_in_method}`) }))
  }
  if (property?.check_in_instructions) lines.push('', property.check_in_instructions.trim())
  const forGuest = confirmed
    ? (property?.facts ?? []).filter((fact) => fact.audience === 'guest').map((fact) => fact.text.trim())
    : []
  if (forGuest.length > 0) lines.push('', ...forGuest)

  // A missing greeting would otherwise leave the text starting with a blank line.
  return lines.join('\n').trimStart()
}
