import type { PublicOfferBooking } from '../../api/public'

/** Dates just held from a flat's page: what the guest is told, kept on this phone until the hold runs out. */
export interface Held {
  booking: PublicOfferBooking
  services: number
  checkIn: string
  checkOut: string
}

const key = (code: string) => `stay-held:${code}`

export function keepHeld(code: string, held: Held) {
  try {
    if (held.booking.expires_at) localStorage.setItem(key(code), JSON.stringify(held))
  } catch {
    // A private window: the page tells it until it is closed.
  }
}

export function heldNow(code: string): Held | null {
  try {
    const held = JSON.parse(localStorage.getItem(key(code)) ?? 'null') as Held | null
    if (held?.booking.expires_at && Date.parse(held.booking.expires_at) > Date.now()) return held
    localStorage.removeItem(key(code))
  } catch {
    // Nothing kept, or not readable: the flat's page as usual.
  }
  return null
}
