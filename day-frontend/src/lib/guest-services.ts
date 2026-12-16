/** The services a guest picks on their booking page: a choice of ids, each ordered once.
 *  Kept apart to be tested. */

import { isAxiosError } from 'axios'
import type { GuestServiceOffer } from '../api/public'

/** Picked, or not any more. */
export const toggleChoice = (chosen: string[], id: string): string[] =>
  chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]

/** The chosen services that may still be ordered, in the page's order. */
export const chosenOffers = (offers: GuestServiceOffer[], chosen: string[]): GuestServiceOffer[] =>
  offers.filter((offer) => offer.available && chosen.includes(offer.id))

export const offersTotal = (offers: GuestServiceOffer[]) => offers.reduce((sum, offer) => sum + offer.total, 0)

/** The server's refusal of one service in an order: which and why; null for any other failure. */
export function serviceRefusal(error: unknown): { productId: string; reason: 'too_late' | 'taken' | 'ordered' } | null {
  if (!isAxiosError(error) || error.response?.status !== 409) return null
  const detail = error.response.data?.detail
  if (!detail || typeof detail !== 'object' || detail.code !== 'service_unavailable') return null
  return { productId: String(detail.product_id), reason: detail.reason }
}
