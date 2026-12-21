/** The services a manager adds to a booking: what is ticked and what it comes to. Kept apart to be tested. */

import type { BookingServiceOffer } from '../api/guest-orders'

/** The ticked services that may still be had, in the list's order. */
export const pickedServices = (offers: BookingServiceOffer[], chosen: string[]): BookingServiceOffer[] =>
  offers.filter((offer) => offer.available && chosen.includes(offer.product_id))

export const servicesTotal = (offers: BookingServiceOffer[]) => offers.reduce((sum, offer) => sum + offer.total, 0)
